// Stage 2, known bodies (PIPE-known-bodies): one office per state legislative district, the U.S.
// House and Senate offices with Congress pay, their regular general elections in a state with no
// rules module (D-940), the current legislators and members of Congress as people and
// officeholders, and the photo pointers of the photo stage, from the Open States and
// congress-legislators files (D-313, D-314, D-320). A House entry's floterial districts are built
// here too, with their district and geometry rows (PIPE-geometry step 10). Holders' `since` and
// `term_end` come from `legislators-current.yaml` and the Open States legislator files, each term
// end checked against the cited term-start rule (O-D, D-944); Congress offices carry their
// constitutional eligibility. `US` builds the President and the Vice President (step 4b, D-943).
import { createHash } from 'node:crypto';
import { rulesFor } from '@citizenrun/rules';
import type { StateRules } from '@citizenrun/rules';
import {
  BDistrictSchema,
  BElectionSchema,
  BGeometrySchema,
  BJurisdictionSchema,
  BOfficeholderSchema,
  BOfficePowerSchema,
  BOfficeSchema,
  BPersonSchema,
  IsoDateSchema,
  IsoInstantSchema,
  SOURCE_URL_MAX,
  SafeUrlSchema,
  SlugSchema,
  kebab,
  officeSlugBase,
  parseSafeUrl,
  personSlug,
  sldlUnionDistrictKey,
} from '@citizenrun/shared';
import type {
  BDistrict,
  BElection,
  BGeometry,
  BOffice,
  BOfficePower,
  BOfficeholder,
  BPerson,
  FieldMetaMap,
  FieldMetaRow,
} from '@citizenrun/shared';
import { z } from 'zod';
import { resolve } from '../lib/confidence.ts';
import type { Evidence } from '../lib/confidence.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { writeConflicts } from '../lib/conflicts.ts';
import type { ConflictRow } from '../lib/conflicts.ts';
import { loadElectoralVotes, loadParties, loadTermLimitsFile } from '../lib/data-files.ts';
import type { PartiesFile, TermLimitsFile } from '../lib/data-files.ts';
import { normaliseParty } from '../lib/party.ts';
import type { RunContext, StageModule, StageOptions, StageResult } from '../lib/runner.ts';
import { assignSlugs, loadSlugRegistry, officeIdentity } from '../lib/slug.ts';
import { PIPELINE_STATES, isTerritoryCode } from '../lib/states.ts';
import type { SlugRegistry } from '../lib/slug.ts';
import {
  hasSalarySeries,
  matchesLegislativePeriod,
  payForRules,
  payInForce,
} from '../pay/appropriations.ts';
import { OHIO_LEGISLATURE_STATUTE, ohioLegislatorSalary } from '../pay/ohio-statutory.ts';
import { PAY_EVIDENCE_FILE, payReceipts, payStamps } from '../pay/evidence.ts';
import {
  CLERK_MEMBERS_URL,
  buildClerkHouseState,
  loadClerkMemberRoster,
} from '../records/committees-congress.ts';
import type { ClerkHouseState, ClerkMemberRoster } from '../records/committees-congress.ts';
import {
  CO_DEFAULT_SESSION_STARTS,
  CO_LEGISLATURE_TERM_LIMIT_CITATION,
  isColoradoTermLimitsCurrent,
} from '../sources/co-term-limits.ts';
import type { ColoradoTermLimitRow, ColoradoTermLimitsData } from '../sources/co-term-limits.ts';
import { CongressCommitteesFormatError } from '../sources/congress-committees.ts';
import { loadLegislators, officialCongressUrl, parseLegislatorsCsv } from '../sources/congress.ts';
import type { Legislator } from '../sources/congress.ts';
import {
  CONGRESS_TERMS_DATASET,
  CongressTermsUnreadableError,
  LEGISLATORS_YAML_URL,
  loadCongressTerms,
  memberTerms,
} from '../sources/congress-terms.ts';
import type { CongressMember } from '../sources/congress-terms.ts';
import {
  EXECUTIVE_DATASET,
  ExecutiveUnreadableError,
  currentHolders,
  loadExecutive,
} from '../sources/congress-executive.ts';
import {
  DatasetFileMissingError,
  DatasetUnavailableError,
  datasetEntry,
} from '../sources/dataset.ts';
import {
  OPENSTATES_PEOPLE_DATASET,
  OPENSTATES_SETTINGS_URL,
  isCurrentRole,
  isLegislativeRole,
  isWithinRoleHold,
  loadExecutives,
} from '../sources/openstates-executive.ts';
import {
  ROLE_GAP_DAYS,
  legislatorTerms,
  loadLegislature,
} from '../sources/openstates-legislature.ts';
import type {
  LegislatorRole,
  LegislatorRoles,
  OpenStatesVacancy,
} from '../sources/openstates-legislature.ts';
import { mapperFor } from '../sources/openstates-districts/index.ts';
import type { DistrictMapper } from '../sources/openstates-districts/index.ts';
import {
  corroborateWithOpenStatesPulls,
  loadOpenStatesPullSignals,
} from '../sources/openstates-pulls.ts';
import type { OpenStatesPullSummary } from '../sources/openstates-pulls.ts';
import {
  OPENSTATES_FALLBACK_MAX_AGE_DAYS,
  evaluateOpenStatesStaleness,
  loadOpenStates,
  officialWebsite,
  parseOpenStatesCsv,
  wikipediaUrls,
} from '../sources/openstates.ts';
import type {
  LoadedOpenStatesFile,
  OpenStatesChamber,
  OpenStatesPerson,
} from '../sources/openstates.ts';
import { matchWaHouse, readWaHouse } from '../sources/wa-house.ts';
import type { WaHouseSeat } from '../sources/wa-house.ts';
import {
  indexMeLegislature,
  meChamberSeatMatchesPerson,
  readMeLegislature,
} from '../sources/me-legislature.ts';
import type { MeChamberSeat, MeLegislatureRoster } from '../sources/me-legislature.ts';
import type { CitedNode } from '../templates/cited.ts';
import type { GroundedMark } from '../templates/ground.ts';
import { citedConfidence, citedMeta, readTemplateOutput } from '../templates/output.ts';
import type { CitedMetaNode, TemplateOutput } from '../templates/output.ts';
import type {
  ChamberEntry,
  FederalEntry,
  StaggerGroup,
  TermStartRule,
} from '../templates/schema.ts';
import { termEndFor } from '../templates/term-start.ts';
import { fillLabel, fillTitle } from '../templates/title.ts';
import { floterialLabelErrors } from '../templates/validate.ts';
import { chamberEligibility } from './expand/eligibility.ts';
import { turnoutClasses, turnoutKey } from './expand/turnout.ts';
import type { DatedContest } from './expand/turnout.ts';
import { contestsInWindow, nextElecting, nextScheduledContest } from './shared/contests.ts';
import type { WindowContest } from './shared/contests.ts';
import { computedEvidence } from './shared/evidence.ts';
import { GeometryInputMissing, unionRow } from './shared/geometry-rows.ts';
import { rosterInput } from './shared/roster-input.ts';
import { OFFICE_REFS_FILE, OfficeRefRowSchema } from './shared/office-ref.ts';
import type { OfficeRefRow } from './shared/office-ref.ts';
import { PERSON_SOURCES_FILE, PersonSourceRowSchema } from './shared/person-source.ts';
import type { PersonSourceRow } from './shared/person-source.ts';
import { loadRelevanceDefaults } from './shared/reference.ts';
import type { RelevanceDefaults } from './shared/reference.ts';
import { repoRoot } from './shared/repo.ts';
import { listStageStates, loadStageRows } from './shared/stage-io.ts';
import {
  CONGRESS_PAY,
  CONGRESS_PAY_AS_OF,
  CONGRESS_TERM_START,
  HOUSE_TERM,
  PR_RESIDENT_COMMISSIONER_TERM,
  SENATE_CLASS_FIRST,
  SENATE_TERM,
  senateClassesOfState,
  congressEligibility,
  federalGeneralContests,
  federalOfficeOf,
  groundFederalTerms,
  nextFederalGeneral,
  successorElectionYear,
} from './federal.ts';
import type { CongressPay, FederalMarks, FederalOffice } from './federal.ts';
import { legislativeProofs } from './legislative-proofs.ts';
import { housePositions } from './house-positions.ts';
import { NATION_STATE, buildNational } from './national.ts';
import type { NationalInput } from './national.ts';
import { chamberPageFields, loadChamberPages } from './known/chamber-pages.ts';
import type { ChamberPageIndex } from './known/chamber-pages.ts';
import { groundPresidency } from './presidency.ts';

export type SlugRequest = { identity: string; base: string };
export type SlugAssigner = (requests: readonly SlugRequest[]) => ReadonlyMap<string, string>;

export type KnownInput = {
  readonly state: string;
  readonly stateFips: string;
  readonly stateName: string;
  readonly today: string;
  readonly now: Date;
  readonly districts: readonly BDistrict[]; // stage 1's districts of the state
  readonly template: TemplateOutput | null; // stage 3's output, or null
  readonly rules: StateRules | null; // rulesFor(state)
  readonly openStates: readonly OpenStatesPerson[];
  /** Current WA House roster matched by district, full name and party, keyed by Open States ID. */
  readonly waHouse?: ReadonlyMap<string, WaHouseSeat>;
  /** Official daily Maine House and Senate member lists (`ME` only). */
  readonly meLegislature?: MeLegislatureRoster | null;
  readonly legislators: readonly Legislator[]; // already filtered to the state
  readonly federalMarks: FederalMarks;
  readonly relevanceDefaults: RelevanceDefaults;
  readonly parties: PartiesFile; // data/parties.yaml, for normaliseParty
  readonly assignSlugs: SlugAssigner; // PIPE-slugs over the offices registry snapshot
  readonly assignPersonSlugs: SlugAssigner; // PIPE-slugs over the people registry snapshot
  readonly openStatesCheckedAt: string;
  readonly legislatorsCheckedAt: string;
  /** The state's Open States label mapper; absent: mapperFor(state, stateFips). */
  readonly mapper?: DistrictMapper;
  /** `legislators-current.yaml` by bioguide id; absent or null: Congress holders get no dates. */
  readonly congressTerms?: HolderFile<ReadonlyMap<string, CongressMember>> | null;
  /** The Open States legislator files by person id; absent or null: legislators get no dates. */
  readonly legislature?: HolderFile<ReadonlyMap<string, LegislatorRoles>> | null;
  /** Verified legislative chamber and contact pages (`data/chamber-pages.yaml`). */
  readonly chamberPages?: ChamberPageIndex;
  /** House Clerk `MemberData.xml` roster for sworn-in dates and vacancies; absent or null: none. */
  readonly clerkHouse?: HolderFile<ClerkMemberRoster> | null;
  /** Open pull-request change signals on `openstates/people` (second record only, never alone). */
  readonly openStatesPulls?: OpenStatesPullSummary | null;
  /** Vacant legislative and House seats parsed from the archive root `settings.yml`. */
  readonly openStatesVacancies?: HolderFile<readonly OpenStatesVacancy[]> | null;
  /** Colorado General Assembly term-limits publication rows (`CO` only). */
  readonly coTermLimits?: HolderFile<ColoradoTermLimitsData> | null;
  /** State term-limit rules and session convening dates (`data/term-limits/<st>.yaml`). */
  readonly termLimitsFile?: TermLimitsFile | null;
};

/**
 * One seat-level vacancy record from an authoritative seat register (`settings.yml` or House
 * Clerk `MemberData.xml`). Kept separate from `offices.vacant_seats_up_next` so `openSeatOf`
 * does not mark the next regular race an open seat when a winner was already elected.
 */
export const KnownSeatVacancyRowSchema = z.strictObject({
  office_key: SlugSchema,
  source: z.enum(['openstates-settings', 'house-clerk-members']),
  /** `vacant` while active; `review_due` once `vacant_until` has passed with no seated holder. */
  status: z.enum(['vacant', 'review_due']),
  vacated_on: IsoDateSchema.nullable(),
  vacant_until: IsoDateSchema.nullable(),
  source_url: SafeUrlSchema,
  checked_at: IsoInstantSchema,
});
export type KnownSeatVacancyRow = z.infer<typeof KnownSeatVacancyRowSchema>;

/** A holder file's rows and the instant it was read. */
export type HolderFile<T> = { readonly rows: T; readonly checkedAt: string };

export const KNOWN_COUNTS = [
  'legislators',
  'legislator_unmapped',
  'legislator_seat_corrected',
  'legislator_held_past_term_end',
  'legislator_archive_only_current',
  'members',
  'member_unmapped',
  'holder_position_unknown',
  'holders_exceed_seats',
  'district_group_unmatched',
  'federal_elections',
  'holders_since_known',
  'holders_term_end_known',
  'holders_term_end_agree',
  'holders_term_end_conflict',
  'house_clerk_sworn',
  'house_clerk_vacancies',
  'house_clerk_stale_congress',
  'openstates_open_pr_signals',
  'openstates_open_pr_corroborated',
  'openstates_vacancies_active',
  'openstates_vacancies_expired_review',
  'openstates_vacancies_unmapped',
  'openstates_vacancies_stale_holder_suppressed',
  'co_term_limits_applied',
  'co_term_limits_stale_assembly',
  'me_chamber_confirmed',
  'me_chamber_vacancies',
] as const;
export type KnownCount = (typeof KNOWN_COUNTS)[number];

/** Days to hold an ended state legislative term when no successor is yet active in the archive. */
export const LEGISLATOR_HOLD_DAYS = 60;

export type ArchiveLegislatorSeat =
  | {
      readonly kind: 'current';
      readonly chamber: OpenStatesChamber;
      readonly district: string;
      readonly since: string | null;
      readonly termEnd: string | null;
    }
  | {
      readonly kind: 'held';
      readonly chamber: OpenStatesChamber;
      readonly district: string;
      readonly since: string | null;
      readonly termEnd: string | null;
      readonly termEndedOn: string;
    }
  | { readonly kind: 'expired' };

const MS_PER_DAY = 86_400_000;
/**
 * Maximum days after the first new-cycle start in a chamber before clearing the turnover hold
 * even if total new starts remain below half of the prior cycle's turnover (e.g. a small or
 * unusually low-turnover chamber).
 */
const CHAMBER_TURNOVER_GRACE_DAYS = 45;

function isoDayNumber(date: string): number {
  return Date.parse(`${date}T00:00:00.000Z`) / MS_PER_DAY;
}

function addIsoDays(date: string, days: number): string {
  return new Date((isoDayNumber(date) + days) * MS_PER_DAY).toISOString().slice(0, 10);
}

function shiftIsoYears(date: string, deltaYears: number): string {
  const year = Number(date.slice(0, 4)) + deltaYears;
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(Math.min(day, lastDay)).padStart(2, '0')}`;
}

function archiveChamber(type: string): OpenStatesChamber | null {
  if (type === 'upper' || type === 'lower' || type === 'legislature') return type;
  return null;
}

function unbrokenSinceAt(ordered: readonly LegislatorRole[], at: number): string | null {
  const target = ordered[at];
  if (target === undefined) return null;
  let first = target;
  for (let i = at - 1; i >= 0; i -= 1) {
    const previous = ordered[i];
    if (
      previous === undefined ||
      previous.type !== target.type ||
      previous.district !== target.district ||
      previous.endDate === null ||
      first.startDate === null ||
      isoDayNumber(first.startDate) - isoDayNumber(previous.endDate) > ROLE_GAP_DAYS
    ) {
      break;
    }
    first = previous;
  }
  return first.startDate;
}

/**
 * Resolves a legislator's true chamber and district from the publisher's YAML archive rather
 * than trusting the generated CSV's `current_chamber` / `current_district`. Holds recently ended
 * terms for up to `holdDays` calendar days with `termEndedOn` set.
 */
export function resolveLegislatorArchiveSeat(
  person: LegislatorRoles,
  today: string,
  holdDays: number = LEGISLATOR_HOLD_DAYS,
): ArchiveLegislatorSeat | null {
  const legislative = person.roles
    .filter(
      (role) => isLegislativeRole(role.type) && role.district !== null && role.district !== '',
    )
    .sort((a, b) => {
      const left = a.startDate ?? '';
      const right = b.startDate ?? '';
      return left < right ? -1 : left > right ? 1 : 0;
    });
  if (legislative.length === 0) return null;

  let currentAt = -1;
  for (let i = 0; i < legislative.length; i += 1) {
    const role = legislative[i];
    if (role !== undefined && isCurrentRole(role, today)) {
      currentAt = i;
    }
  }
  if (currentAt >= 0) {
    const role = legislative[currentAt];
    const chamber = role ? archiveChamber(role.type) : null;
    if (role !== undefined && chamber !== null && role.district !== null) {
      return {
        kind: 'current',
        chamber,
        district: role.district,
        since: unbrokenSinceAt(legislative, currentAt),
        termEnd: role.endDate,
      };
    }
  }

  let heldAt = -1;
  let latestEnd: string | null = null;
  for (let i = 0; i < legislative.length; i += 1) {
    const role = legislative[i];
    if (
      role !== undefined &&
      role.endDate !== null &&
      isWithinRoleHold(role, today, holdDays) &&
      (latestEnd === null || role.endDate >= latestEnd)
    ) {
      heldAt = i;
      latestEnd = role.endDate;
    }
  }
  if (heldAt >= 0 && latestEnd !== null) {
    const role = legislative[heldAt];
    const chamber = role ? archiveChamber(role.type) : null;
    if (role !== undefined && chamber !== null && role.district !== null) {
      return {
        kind: 'held',
        chamber,
        district: role.district,
        since: unbrokenSinceAt(legislative, heldAt),
        termEnd: role.endDate,
        termEndedOn: latestEnd,
      };
    }
  }

  return { kind: 'expired' };
}

export type KnownOutput = {
  readonly offices: readonly BOffice[];
  readonly officePowers: readonly BOfficePower[];
  readonly people: readonly BPerson[];
  readonly officeholders: readonly BOfficeholder[];
  readonly officeRefs: readonly OfficeRefRow[];
  readonly personSources: readonly PersonSourceRow[];
  /** The federal general elections of PIPE-known-bodies step 4a; none with a rules module. */
  readonly elections: readonly BElection[];
  readonly counts: Readonly<Record<KnownCount, number>>;
  /**
   * The floterial district rows. Their `geom_hash` is provisional until `withGeometryHashes` gives
   * each the hash of its dissolved geometry row (`floterialGeometry`).
   */
  readonly districts: readonly BDistrict[];
  /** Each floterial district key with its components' `tiger:sldl:<GEOID>` keys. */
  readonly unions: readonly { readonly key: string; readonly componentKeys: readonly string[] }[];
  /** The first error of rule 10's floterial label clauses; with one, no floterial row is built. */
  readonly floterialError: string | null;
  /** The holder term ends whose two sources disagree (`reports/conflicts/s02-known/<ST>`). */
  readonly conflicts: readonly ConflictRow[];
  /** Seat-level vacancy records (`settings.yml` and House Clerk `MemberData.xml`), never written to `vacant_seats_up_next`. */
  readonly vacancies: readonly KnownSeatVacancyRow[];
};

/** The name given to `writeRows` for each of the stage's files. */
export const S02_KNOWN_FILES = {
  offices: 'offices',
  officePowers: 'office_powers',
  people: 'people',
  officeholders: 'officeholders',
  officeRefs: OFFICE_REFS_FILE,
  personSources: PERSON_SOURCES_FILE,
  elections: 'elections',
  districts: 'districts',
  geometry: 'geometry',
  electorContests: 'elector_contests',
  vacancies: 'vacancies',
} as const;

type PowerDraft = Omit<BOfficePower, 'source_key' | 'office_key'>;

/** An office before its slug is known. */
type OfficeDraft = {
  readonly identity: string;
  readonly typeId: string;
  readonly districtKey: string;
  readonly title: string;
  readonly seats: number;
  readonly partisan: boolean | null;
  readonly termYears: number | null;
  readonly termLimitTerms: number | null;
  readonly pay: PayColumns;
  readonly schedule: string | null;
  readonly trackSet: string | null;
  readonly stagger: readonly StaggerGroup[];
  readonly staggerGroup: string | null;
  readonly fieldMeta: FieldMetaMap;
  readonly powers: readonly PowerDraft[];
  readonly templateSeats: number | null;
  readonly population: number | null;
  readonly holders: readonly string[]; // person keys
  readonly positionProof?: FieldMetaRow;
  /** The cited term-start rule of the office's chamber, with its grounding mark (O-D). */
  readonly termStart: TermStartNode | null;
};

/** A cited term-start rule and the mark stage 3 or the federal grounding gave its quote. */
type TermStartNode = {
  readonly node: CitedNode & { readonly value: TermStartRule };
  readonly mark: GroundedMark | undefined;
};

/** Where a holder's dates are read: a member's bioguide id, or a legislator's id and seat. */
type Holding =
  | { readonly kind: 'congress'; readonly bioguide: string }
  | {
      readonly kind: 'openstates';
      readonly id: string;
      readonly chamber: string;
      readonly district: string;
      readonly archiveSince?: string | null;
      readonly archiveTermEnd?: string | null;
      readonly termEndedOn?: string | null;
    };

type PayColumns = {
  readonly pay_kind: BOffice['pay_kind'];
  readonly pay_amount_cents: number | null;
  readonly pay_period: BOffice['pay_period'];
  readonly pay_annual_cents: number | null;
};

const NO_PAY: PayColumns = {
  pay_kind: null,
  pay_amount_cents: null,
  pay_period: null,
  pay_annual_cents: null,
};

const MONTHS_PER_YEAR = 12;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function sortBy<T>(rows: readonly T[], key: (row: T) => string): T[] {
  return [...rows].sort((a, b) => byteOrder(key(a), key(b)));
}

const LEGISLATIVE_LAYERS = { sldu: 'state-senate', sldl: 'state-house' } as const;
type LegislativeLayer = keyof typeof LEGISLATIVE_LAYERS;

/** The district's GEOID: the part of its key after `tiger:<layer>:`. */
function geoidOf(key: string, layer: string): string {
  return key.slice(`tiger:${layer}:`.length);
}

/** `021` is `21`, `01A` is `1A`. */
function districtLabel(geoid: string): string {
  const code = geoid.slice(-3).replace(/^0+/, '');
  return code === '' ? '0' : code;
}

/** Pay columns from a template pay entry (T-offices); none for a county pay rule or a local value. */
function payColumns(
  state: string,
  today: string,
  out: TemplateOutput,
  base: string,
  chamber: ChamberEntry,
): { columns: PayColumns; fieldMeta: FieldMetaMap } {
  const next = chamber.next_pay;
  const useNext = next !== undefined && payInForce(next.source_url, today, chamber.office_type);
  const pay = useNext ? next : chamber.pay;
  const path = base + (useNext ? '.next_pay' : '.pay');
  if (
    pay === null ||
    !('kind' in pay) ||
    (pay.period === 'day' && out.state !== state) ||
    !matchesLegislativePeriod(state, pay) ||
    !payInForce(pay.source_url, today, chamber.office_type)
  ) {
    return { columns: NO_PAY, fieldMeta: {} };
  }
  // A new term needs independent proof. An unpaid chamber also requires an
  // explicit, verified statement: missing salary evidence cannot establish zero.
  if (
    (next !== undefined ||
      hasSalarySeries(pay.source_url) ||
      pay.kind === 'none' ||
      pay.period === 'day') &&
    out.grounded[path]?.grounded !== true
  ) {
    return { columns: NO_PAY, fieldMeta: {} };
  }
  let amountCents = pay.amount_cents;
  let effectivePay = pay;
  if (pay.source_url === OHIO_LEGISLATURE_STATUTE) {
    const rate = ohioLegislatorSalary(pay.quote, today, chamber.office_type);
    if (
      state !== 'OH' ||
      pay.kind !== 'salary' ||
      pay.period !== 'year' ||
      rate === null ||
      rate.base2027 !== pay.amount_cents
    ) {
      return { columns: NO_PAY, fieldMeta: {} };
    }
    amountCents = rate.amount;
    effectivePay = { ...pay, citation: rate.citation };
  }
  const meta = citedMeta(out, path, effectivePay);
  const annual =
    pay.period === 'year'
      ? amountCents
      : pay.period === 'month'
        ? amountCents * MONTHS_PER_YEAR
        : null;
  const fieldMeta: FieldMetaMap = {
    pay_kind: meta,
    pay_amount_cents: meta,
    pay_period: meta,
  };
  if (annual !== null) {
    fieldMeta['pay_annual_cents'] = meta;
  }
  return {
    columns: {
      pay_kind: pay.kind,
      pay_amount_cents: amountCents,
      pay_period: pay.period,
      pay_annual_cents: annual,
    },
    fieldMeta,
  };
}

/** A cited value and its `field_meta` entry, or null and no entry. */
function citedValue<T>(
  template: TemplateOutput,
  path: string,
  node: (CitedMetaNode & { readonly value: T }) | null,
): { value: T | null; meta: FieldMetaRow | null } {
  return node === null
    ? { value: null, meta: null }
    : { value: node.value, meta: citedMeta(template, path, node) };
}

function defaultPowers(defaults: RelevanceDefaults, typeId: string): readonly PowerDraft[] {
  const powers = defaults.get(typeId);
  if (powers === undefined) {
    return [];
  }
  return [...powers.entries()].map(([powerId, relevance]) => ({
    power_id: powerId,
    relevance,
    quote: null,
    source_url: null,
    confidence: 'low' as const,
    checked_at: null,
  }));
}

function chamberPowers(
  template: TemplateOutput,
  base: string,
  entry: ChamberEntry,
  defaults: RelevanceDefaults,
): readonly PowerDraft[] {
  if (entry.powers.length === 0) {
    return defaultPowers(defaults, entry.office_type);
  }
  return entry.powers.map((power, j) => {
    const path = `${base}.powers.${String(j)}`;
    return {
      power_id: power.power,
      relevance: power.relevance,
      quote: power.quote,
      source_url: power.source_url,
      confidence: citedConfidence(template, path),
      checked_at: template.grounded[path]?.checked_at ?? null,
    };
  });
}

/** A chamber entry's cited term-start rule with its grounding mark, or null when it has none. */
function chamberTermStart(
  template: TemplateOutput,
  base: string,
  entry: ChamberEntry,
): TermStartNode | null {
  return entry.term_start === null
    ? null
    : { node: entry.term_start, mark: template.grounded[`${base}.term_start`] };
}

/** The `district_groups` item a district label belongs to, or null. */
function matchGroup(
  entry: ChamberEntry,
  label: string,
): ChamberEntry['district_groups'][number] | null {
  const number = /^\d+$/.test(label) ? Number(label) : null;
  for (const item of entry.district_groups) {
    const { districts } = item;
    if (districts === 'all') {
      return item;
    }
    if (districts === 'odd' || districts === 'even') {
      if (number !== null && number % 2 === (districts === 'odd' ? 1 : 0)) {
        return item;
      }
      continue;
    }
    if (districts.includes(label)) {
      return item;
    }
  }
  return null;
}

/** The group of a floterial district: the item whose districts are `all` or list its label. */
function matchFloterialGroup(
  entry: ChamberEntry,
  label: string,
): ChamberEntry['district_groups'][number] | null {
  return (
    entry.district_groups.find(
      (item) =>
        item.districts === 'all' ||
        (Array.isArray(item.districts) && item.districts.includes(label)),
    ) ?? null
  );
}

/** An office's stagger item: its group's seats up when the group sets them, else every seat. */
function staggerOf(
  group: ChamberEntry['district_groups'][number] | null,
  seats: number,
): StaggerGroup[] {
  if (group === null) {
    return [];
  }
  const up = group.seats_up === undefined ? seats : Math.min(group.seats_up, seats);
  return [{ group: group.group, seats: up, every: group.every, first: group.first }];
}

const BLOCKS_COVERED = /^blocks covered: (\d+)$/;

/**
 * A floterial district's population and voting-age population: the sums of its components',
 * null when any component's is null. Each keeps a block-sum `field_meta` entry when every
 * component's entry is one from the same source and year (the components' blocks are disjoint).
 */
function summedPopulation(components: readonly BDistrict[]): {
  population: number | null;
  population_18: number | null;
  field_meta: FieldMetaMap;
} {
  const fieldMeta: FieldMetaMap = {};
  const sum = (field: 'population' | 'population_18'): number | null => {
    let total = 0;
    for (const district of components) {
      const value = district[field];
      if (value === null) {
        return null;
      }
      total += value;
    }
    const metas = components.map((district) => district.field_meta[field]);
    const [first] = metas;
    let blocks = 0;
    let checkedAt = first?.checked_at ?? '';
    for (const meta of metas) {
      const covered = BLOCKS_COVERED.exec(meta?.quote ?? '')?.[1];
      if (
        meta === undefined ||
        first === undefined ||
        covered === undefined ||
        meta.population_source !== 'pl94171-block-sum' ||
        meta.source_url !== first.source_url ||
        meta.population_year !== first.population_year ||
        meta.confidence !== first.confidence
      ) {
        return total;
      }
      blocks += Number(covered);
      checkedAt = meta.checked_at > checkedAt ? meta.checked_at : checkedAt;
    }
    if (first !== undefined) {
      fieldMeta[field] = {
        ...first,
        quote: `blocks covered: ${String(blocks)}`,
        checked_at: checkedAt,
      };
    }
    return total;
  };
  return {
    population: sum('population'),
    population_18: sum('population_18'),
    field_meta: fieldMeta,
  };
}

/** A provisional hash of a floterial district, from its component keys, until its geometry exists. */
function provisionalHash(componentKeys: readonly string[]): string {
  return createHash('sha256')
    .update(`floterial:${componentKeys.join(',')}`, 'utf8')
    .digest('hex');
}

/** A federal term's `field_meta` entry: medium when its quote is grounded, low otherwise. */
function federalTermMeta(node: CitedNode, mark: GroundedMark, now: Date): FieldMetaRow {
  return {
    source_url: node.source_url,
    quote: node.quote,
    confidence: mark.grounded ? 'medium' : 'low',
    checked_at: mark.checked_at ?? now.toISOString(),
    rule_citation: node.citation,
  };
}

/** A holder's dates as one source states them, with that source's proof (O-D). */
export type HolderDateSource = {
  readonly since: string | null;
  readonly termEnd: string | null;
  readonly currentStart?: string | null;
  readonly sourceUrl: string;
  readonly sinceQuote: string;
  readonly termEndQuote: string;
  readonly checkedAt: string;
};

/** The cited term-start rule a term end is checked against, and the election of the successor. */
export type HolderDateRule = TermStartNode & {
  readonly electionYear: number;
  readonly electionDate?: string | null;
};

export type HolderDates = {
  readonly since: string | null;
  readonly term_end: string | null;
  readonly field_meta: FieldMetaMap;
  /** The term end's disagreement, as a row of the stage's conflicts report; null when none. */
  readonly conflict: ConflictRow | null;
  /** The term end is high from the source and the rule agreeing. */
  readonly agree: boolean;
};

/** The term end a grounded rule gives for the successor's election, as `computed` evidence. */
function ruleEvidence(rule: HolderDateRule | null): Evidence | null {
  if (rule === null || rule.mark?.grounded !== true || rule.mark.checked_at === null) {
    return null;
  }
  let value: string;
  try {
    value = termEndFor(rule.node.value, rule.electionYear, {
      electionDate: rule.electionDate ?? null,
    });
  } catch (error) {
    if (error instanceof RangeError) {
      return null;
    }
    throw error;
  }
  return {
    kind: 'computed',
    value,
    source_url: rule.node.source_url,
    quote: rule.node.quote,
    rule_citation: rule.node.citation,
    checked_at: rule.mark.checked_at,
  };
}

/**
 * A holder's `since` and `term_end` with their proof (PIPE-known-bodies step 5, A10): `since` from
 * the source alone (never from a rule: appointments and specials start mid-term); `term_end` from
 * the source checked against the cited term-start rule for the successor's election, resolved with
 * `keepSources`, so agreement is high with `second_source_url` and a disagreement keeps the
 * source's value at medium with `conflict` and a conflicts row keyed by `rowKey`. Pure.
 */
export function holderDates(
  rowKey: string,
  source: HolderDateSource | null,
  rule: HolderDateRule | null,
  now: Date,
  reviewed?: { readonly since: Evidence; readonly termEnd: readonly Evidence[] },
): HolderDates {
  const datasetOf = (value: string, quote: string): Evidence => ({
    kind: 'dataset',
    value,
    source_url: source?.sourceUrl ?? null,
    quote,
    rule_citation: null,
    checked_at: source?.checkedAt ?? now.toISOString(),
  });
  const fieldMeta: FieldMetaMap = {};
  const sinceEvidence =
    source === null || source.since === null ? [] : [datasetOf(source.since, source.sinceQuote)];
  if (reviewed) sinceEvidence.push(reviewed.since);
  const since = resolve('since', sinceEvidence, now, { keepSources: true });
  if (since.meta !== null) {
    fieldMeta['since'] = since.meta;
  }
  const computed = ruleEvidence(rule);
  const termEndEvidence = [
    ...(source === null || source.termEnd === null
      ? []
      : [datasetOf(source.termEnd, source.termEndQuote)]),
    ...(computed === null ? [] : [computed]),
    ...(reviewed?.termEnd ?? []),
  ];
  const termEnd = resolve('term_end', termEndEvidence, now, { keepSources: true });
  const termEndValue = typeof termEnd.value === 'string' ? termEnd.value : null;
  let conflict: ConflictRow | null = null;
  if (termEnd.meta !== null && termEndValue !== null) {
    fieldMeta['term_end'] = termEnd.meta;
    const others = termEnd.meta.conflict ?? [];
    if (others.length > 0) {
      conflict = {
        table: 'officeholders',
        row_key: rowKey,
        field: 'term_end',
        chosen: {
          value: termEndValue,
          source_url: termEnd.meta.source_url,
          checked_at: termEnd.meta.checked_at,
        },
        others: others.map((other) => ({
          value: other.value,
          source_url: other.source_url,
          quote: other.quote,
          checked_at: other.checked_at,
        })),
      };
    }
  }
  return {
    since: typeof since.value === 'string' ? since.value : null,
    term_end: termEndValue,
    field_meta: fieldMeta,
    conflict,
    agree: termEnd.meta?.second_source_url !== undefined,
  };
}

type ContestHandover = {
  readonly electionYear: number;
  readonly electionDate: string;
  readonly handoverDate: string;
};

function regularContestsByYearAsc(contests: readonly WindowContest[]): readonly {
  readonly electionYear: number;
  readonly electionDate: string;
}[] {
  const byYear = new Map<number, string>();
  const ordered = contests
    .filter((contest) => contest.kind === 'general' || contest.electsOutright)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  for (const contest of ordered) {
    const year = Number(contest.date.slice(0, 4));
    if (!byYear.has(year)) {
      byYear.set(year, contest.date);
    }
  }
  return [...byYear.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([electionYear, electionDate]) => ({ electionYear, electionDate }));
}

function safeTermEndDate(
  rule: TermStartRule,
  electionYear: number,
  electionDate: string | null,
): string | null {
  try {
    return termEndFor(rule, electionYear, { electionDate });
  } catch (error) {
    if (error instanceof RangeError) {
      return null;
    }
    throw error;
  }
}

/**
 * Computes a member's individual term-end rule on a staggered multi-seat district where fewer
 * seats are up at each election than the district holds (e.g. West Virginia Senate: 2 seats per
 * district, 1 seat up every 2 years for a 4-year term). Matches the member's own start date
 * against a statutory term start of the district's stagger cycle and advances by `termYears`
 * until the computed term end lies after `today`. Returns null when the start date is unknown or
 * does not align with a regular term start (such as a mid-term appointment).
 */
function partialStaggeredHolderRule(input: {
  readonly termStart: TermStartNode;
  readonly termYears: number | null;
  readonly stagger: readonly StaggerGroup[];
  readonly contests: readonly WindowContest[];
  readonly startDate: string | null;
  readonly today: string;
}): HolderDateRule | null {
  const { termStart, termYears, stagger, contests, startDate, today } = input;
  if (
    termYears === null ||
    !Number.isInteger(termYears) ||
    termYears <= 0 ||
    startDate === null ||
    stagger.length === 0
  ) {
    return null;
  }
  const startYear = Number(startDate.slice(0, 4));
  if (!Number.isInteger(startYear)) {
    return null;
  }
  const contestsByYear = new Map(
    regularContestsByYearAsc(contests).map((c) => [c.electionYear, c.electionDate]),
  );
  const inStaggerCycle = (year: number): boolean =>
    stagger.some(
      (group) => (((year - group.first) % group.every) + group.every) % group.every === 0,
    );

  let startElectionYear: number | null = null;
  for (let candidateYear = startYear - 2; candidateYear <= startYear + 1; candidateYear += 1) {
    if (!inStaggerCycle(candidateYear)) {
      continue;
    }
    const evaluated = safeTermEndDate(
      termStart.node.value,
      candidateYear,
      contestsByYear.get(candidateYear) ?? null,
    );
    if (evaluated === startDate) {
      startElectionYear = candidateYear;
      break;
    }
  }
  if (startElectionYear === null) {
    return null;
  }

  let endElectionYear = startElectionYear + termYears;
  let endDate = safeTermEndDate(
    termStart.node.value,
    endElectionYear,
    contestsByYear.get(endElectionYear) ?? null,
  );
  if (endDate === null) {
    return null;
  }
  while (endDate <= today) {
    endElectionYear += termYears;
    endDate = safeTermEndDate(
      termStart.node.value,
      endElectionYear,
      contestsByYear.get(endElectionYear) ?? null,
    );
    if (endDate === null) {
      return null;
    }
  }
  return {
    ...termStart,
    electionYear: endElectionYear,
    electionDate: contestsByYear.get(endElectionYear) ?? null,
  };
}

function successorContestOf(
  contests: readonly WindowContest[],
  rule: TermStartRule,
  today: string,
): ContestHandover | null {
  for (const { electionYear, electionDate } of regularContestsByYearAsc(contests)) {
    try {
      const handoverDate = termEndFor(rule, electionYear, { electionDate });
      if (handoverDate > today) {
        return { electionYear, electionDate, handoverDate };
      }
    } catch (error) {
      if (!(error instanceof RangeError)) {
        throw error;
      }
    }
  }
  return null;
}

function latestHandoverOnOrBefore(
  contests: readonly WindowContest[],
  rule: TermStartRule,
  today: string,
): ContestHandover | null {
  let latest: ContestHandover | null = null;
  for (const { electionYear, electionDate } of regularContestsByYearAsc(contests)) {
    try {
      const handoverDate = termEndFor(rule, electionYear, { electionDate });
      if (handoverDate <= today && (latest === null || handoverDate > latest.handoverDate)) {
        latest = { electionYear, electionDate, handoverDate };
      }
    } catch (error) {
      if (!(error instanceof RangeError)) {
        throw error;
      }
    }
  }
  return latest;
}

/**
 * True when the legislator's Open States archive already records a role in the new term that began
 * on `handoverDate` (either a `start_date >= handoverDate` or an `end_date` more than a year after
 * `handoverDate`).
 */
function legislatorHasNewTermProof(
  person: LegislatorRoles | undefined,
  state: string,
  chamber: string,
  district: string,
  handoverDate: string,
): boolean {
  if (person === undefined || person.state !== state) {
    return false;
  }
  const handoverDay = isoDayNumber(handoverDate);
  const targetDistrict = district.trim();
  return person.roles.some((role) => {
    if (
      !isLegislativeRole(role.type) ||
      archiveChamber(role.type) !== chamber ||
      role.district?.trim() !== targetDistrict
    ) {
      return false;
    }
    if (role.startDate !== null && role.startDate >= handoverDate) {
      return true;
    }
    if (role.endDate !== null && isoDayNumber(role.endDate) - handoverDay > 365) {
      return true;
    }
    return false;
  });
}

/**
 * True when the legislator's Open States archive records a role in `(state, chamber, district)`
 * that started on or after `handoverDate` and on or before `today`.
 */
function legislatorHasRoleStartOnOrAfter(
  person: LegislatorRoles | undefined,
  state: string,
  chamber: string,
  district: string,
  handoverDate: string,
  today: string,
): boolean {
  if (person === undefined || person.state !== state) {
    return false;
  }
  const targetDistrict = district.trim();
  return person.roles.some(
    (role) =>
      isLegislativeRole(role.type) &&
      archiveChamber(role.type) === chamber &&
      role.district?.trim() === targetDistrict &&
      role.startDate !== null &&
      role.startDate >= handoverDate &&
      role.startDate <= today,
  );
}

/**
 * The year of the general (or outright-electing contest) that elects the successor of the seat's
 * current holder: the first such year among `contests` whose term under `rule` has not begun by
 * `today`; null when none does.
 */
export function successorYearOf(
  contests: readonly WindowContest[],
  rule: TermStartRule,
  today: string,
): number | null {
  return successorContestOf(contests, rule, today)?.electionYear ?? null;
}

const OPENSTATES_PEOPLE_TREE = 'https://github.com/openstates/people/tree/main/data';

/** The dates a holder's own file states, or null when the file was not read or names no holding. */
function datasetDates(holding: Holding | undefined, input: KnownInput): HolderDateSource | null {
  if (holding === undefined) {
    return null;
  }
  if (holding.kind === 'congress') {
    const file = input.congressTerms ?? null;
    const member = file?.rows.get(holding.bioguide);
    const terms = member === undefined ? null : memberTerms(member);
    if (file === null || terms === null) {
      return null;
    }
    return {
      since: terms.since,
      termEnd: terms.termEnd,
      sourceUrl: LEGISLATORS_YAML_URL,
      sinceQuote: `bioguide ${holding.bioguide}, start ${terms.since}`,
      termEndQuote: `bioguide ${holding.bioguide}, end ${terms.termEnd}`,
      checkedAt: file.checkedAt,
    };
  }
  const file = input.legislature ?? null;
  if (file === null) {
    return null;
  }
  const person = file.rows.get(holding.id);
  const terms =
    person === undefined || person.state !== input.state
      ? null
      : legislatorTerms(person, holding.chamber, holding.district, input.today);
  const since = terms !== null ? terms.since : (holding.archiveSince ?? null);
  const termEnd = terms !== null ? terms.termEnd : (holding.archiveTermEnd ?? null);
  const currentStart = terms !== null ? terms.currentStart : (holding.archiveSince ?? null);
  if (terms === null && holding.termEndedOn === undefined) {
    return null;
  }
  return {
    since,
    termEnd,
    currentStart,
    sourceUrl: `${OPENSTATES_PEOPLE_TREE}/${input.state.toLowerCase()}/legislature`,
    sinceQuote: `${holding.id}, start_date ${since ?? ''}`,
    termEndQuote: `${holding.id}, end_date ${termEnd ?? ''}`,
    checkedAt: file.checkedAt,
  };
}

/**
 * A Congress pay value's `field_meta` entry: medium when its quote is grounded, low otherwise;
 * checked at the grounding, else on the constant's as-of date.
 */
function federalPayMeta(node: CitedNode, mark: GroundedMark): FieldMetaRow {
  return {
    source_url: node.source_url,
    quote: node.quote,
    confidence: mark.grounded ? 'medium' : 'low',
    checked_at: mark.checked_at ?? `${CONGRESS_PAY_AS_OF}T00:00:00.000Z`,
    rule_citation: node.citation,
  };
}

/** A chamber's Congress pay columns and their proof, or none when its constant is not defined. */
function congressPay(
  pay: CongressPay | null,
  mark: GroundedMark,
): { columns: PayColumns; fieldMeta: FieldMetaMap } {
  if (pay === null) {
    return { columns: NO_PAY, fieldMeta: {} };
  }
  const meta = federalPayMeta(pay, mark);
  return {
    columns: {
      pay_kind: 'salary',
      pay_amount_cents: pay.value,
      pay_period: 'year',
      pay_annual_cents: pay.value,
    },
    fieldMeta: {
      pay_kind: meta,
      pay_amount_cents: meta,
      pay_period: meta,
      pay_annual_cents: meta,
    },
  };
}

/**
 * The regular generals of a congressional office in the window of `today`, and its next one after
 * the window when none of them is after `today` (PIPE-known-bodies step 4a).
 */
function federalContests(office: FederalOffice, today: string): readonly WindowContest[] {
  const contests = federalGeneralContests(office, today);
  return contests.some((contest) => contest.date > today)
    ? contests
    : [...contests, nextFederalGeneral(office, today)];
}

/** The election rows of the state's congressional offices, as PIPE-expand step 8 forms them. */
function federalElections(
  state: string,
  pending: readonly { ref: OfficeRefRow; contests: readonly WindowContest[] }[],
  now: Date,
): BElection[] {
  const dated: DatedContest[] = pending.flatMap(({ ref, contests }) =>
    contests.map((contest) => ({
      state,
      date: contest.date,
      kind: contest.kind,
      party: contest.party,
      officeTypeId: ref.office_type_id,
      statewide: ref.office_type_id === 'us-senate',
    })),
  );
  const classes = turnoutClasses(dated);
  const elections: BElection[] = [];
  for (const { ref, contests } of pending) {
    for (const contest of contests) {
      const { meta } = resolve(
        'election_date',
        [computedEvidence(contest.date, contest.dateCitation, null, now)],
        now,
      );
      elections.push(
        BElectionSchema.parse({
          source_key: `${ref.slug}|${turnoutKey(contest)}`,
          office_key: ref.slug,
          election_date: contest.date,
          kind: contest.kind,
          party: contest.party,
          turnout_class: classes.get(turnoutKey(contest)),
          deadline_conflict: null,
          field_meta: meta === null ? {} : { election_date: meta },
        }),
      );
    }
  }
  return elections;
}

function federalEntryFields(
  template: TemplateOutput | null,
  block: 'us_house' | 'us_senate',
): {
  partisan: boolean | null;
  schedule: string | null;
  trackSet: string | null;
  fieldMeta: FieldMetaMap;
} {
  if (template === null) {
    return { partisan: null, schedule: null, trackSet: null, fieldMeta: {} };
  }
  const entry: FederalEntry = template.template.federal[block];
  const partisan = citedValue(template, `federal.${block}.partisan`, entry.partisan);
  return {
    partisan: partisan.value,
    schedule: entry.schedule,
    trackSet: entry.track_set,
    fieldMeta: partisan.meta === null ? {} : { partisan: partisan.meta },
  };
}

/** The member's Wikipedia page from `wikipedia_id`, spaces as underscores, URL-encoded. */
export function congressWikipedia(title: string | null): readonly string[] {
  if (title === null) {
    return [];
  }
  const url = `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;
  return parseSafeUrl(url, SOURCE_URL_MAX) === null ? [] : [url];
}

function partyOf(label: string | null, parties: PartiesFile): string | null {
  return label === null ? null : normaliseParty(label, parties);
}

/** Looks up a House Clerk vacancy for a U.S. House district key (`tiger:cd:<FIPS><DD>`). */
function clerkVacancyForDistrict(
  clerkState: ClerkHouseState,
  state: string,
  districtKey: string,
  houseDistrictsCount: number,
) {
  const geoid = geoidOf(districtKey, 'cd');
  const code = geoid.slice(-2);
  const direct = clerkState.vacanciesByDistrict.get(`${state}${code}`);
  if (direct !== undefined) return direct;
  if (houseDistrictsCount === 1) {
    return (
      clerkState.vacanciesByDistrict.get(`${state}00`) ??
      clerkState.vacanciesByDistrict.get(`${state}98`)
    );
  }
  return undefined;
}

function surnameTokens(name: string): string[] {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length > 1);
}

/** True when a Colorado term-limit row's member name matches the legislator's last name. */
function coMemberMatchesPerson(
  coRow: ColoradoTermLimitRow,
  person: Omit<BPerson, 'slug'> | undefined,
): boolean {
  if (coRow.memberName === null) return true;
  if (person === undefined) return false;
  const rowTokens = surnameTokens(coRow.memberName);
  if (rowTokens.length === 0) return false;
  const lastTokens = surnameTokens(person.last_name ?? person.name);
  const last = lastTokens[lastTokens.length - 1];
  return last !== undefined && rowTokens.includes(last);
}

/** The known bodies of one state, from its stage 1 districts and the two files (pure). */
export function buildKnownBodies(input: KnownInput): KnownOutput {
  const { state, stateFips, template, rules } = input;
  const jurisdictionKey = `state:${state}`;
  const counts: Record<KnownCount, number> = {
    legislators: 0,
    legislator_unmapped: 0,
    legislator_seat_corrected: 0,
    legislator_held_past_term_end: 0,
    legislator_archive_only_current: 0,
    members: 0,
    member_unmapped: 0,
    holder_position_unknown: 0,
    holders_exceed_seats: 0,
    district_group_unmatched: 0,
    federal_elections: 0,
    holders_since_known: 0,
    holders_term_end_known: 0,
    holders_term_end_agree: 0,
    holders_term_end_conflict: 0,
    house_clerk_sworn: 0,
    house_clerk_vacancies: 0,
    house_clerk_stale_congress: 0,
    openstates_open_pr_signals: 0,
    openstates_open_pr_corroborated: 0,
    openstates_vacancies_active: 0,
    openstates_vacancies_expired_review: 0,
    openstates_vacancies_unmapped: 0,
    openstates_vacancies_stale_holder_suppressed: 0,
    co_term_limits_applied: 0,
    co_term_limits_stale_assembly: 0,
    me_chamber_confirmed: 0,
    me_chamber_vacancies: 0,
  };
  const holdings = new Map<string, Holding>();
  const clerkState: ClerkHouseState | null =
    input.clerkHouse !== undefined && input.clerkHouse !== null
      ? buildClerkHouseState(input.clerkHouse.rows, input.today)
      : null;
  if (clerkState !== null && !clerkState.accepted) {
    counts.house_clerk_stale_congress = 1;
  }

  // Colorado General Assembly term-limits publication rows, gated on the active assembly.
  const coTermLimitBySeat = new Map<string, ColoradoTermLimitRow>();
  if (state === 'CO' && input.coTermLimits !== undefined && input.coTermLimits !== null) {
    const sessionStarts =
      input.termLimitsFile !== undefined &&
      input.termLimitsFile !== null &&
      input.termLimitsFile.session_starts.length > 0
        ? input.termLimitsFile.session_starts
        : CO_DEFAULT_SESSION_STARTS;
    if (isColoradoTermLimitsCurrent(input.coTermLimits.rows, input.today, sessionStarts)) {
      for (const row of input.coTermLimits.rows.rows) {
        if (!row.vacant) {
          coTermLimitBySeat.set(`${row.chamber}|${row.district}`, row);
        }
      }
    } else {
      counts.co_term_limits_stale_assembly = 1;
    }
  }

  // The legislative districts, without TIGER's "not defined" areas.
  const legislative = new Map<string, { layer: LegislativeLayer; district: BDistrict }>();
  for (const district of input.districts) {
    for (const layer of ['sldu', 'sldl'] as const) {
      if (
        district.source_key.startsWith(`tiger:${layer}:`) &&
        !geoidOf(district.source_key, layer).endsWith('ZZZ')
      ) {
        legislative.set(district.source_key, { layer, district });
      }
    }
  }

  // Floterial districts of the House entry (PIPE-known-bodies step 3): checked against the labels
  // this stage gives the state's SLDL districts before anything is built (rule 10).
  const chambers = template?.template.legislature ?? [];
  const sldlByLabel = new Map<string, BDistrict>();
  for (const [key, { layer, district }] of sortBy([...legislative.entries()], ([k]) => k)) {
    const label = districtLabel(geoidOf(key, layer));
    if (layer === 'sldl' && !sldlByLabel.has(label)) {
      sldlByLabel.set(label, district);
    }
  }
  const houseIndex = chambers.findIndex((entry) => entry.office_type === 'state-house');
  const house = chambers[houseIndex];
  const floterialItems = house?.floterial_districts ?? [];
  let floterialError: string | null = null;
  const floterials: {
    key: string;
    item: (typeof floterialItems)[number];
    index: number;
    components: BDistrict[];
  }[] = [];
  if (template !== null && floterialItems.length > 0) {
    floterialError =
      floterialLabelErrors(template.template, new Set(sldlByLabel.keys()))[0]?.message ?? null;
    if (floterialError === null) {
      floterialItems.forEach((item, index) => {
        floterials.push({
          key: sldlUnionDistrictKey(state, kebab(item.label)),
          item,
          index,
          components: item.components.flatMap((label) => {
            const found = sldlByLabel.get(label);
            return found === undefined ? [] : [found];
          }),
        });
      });
    }
  }
  const floterialKeys = new Set(floterials.map((f) => f.key));

  // Legislators to districts. People are kept whether or not they map.
  const people = new Map<string, Omit<BPerson, 'slug'>>();
  const personSources = new Map<string, PersonSourceRow>();
  const mappedTo = new Map<string, string[]>(); // district key to person keys
  const mapper = input.mapper ?? mapperFor(state, stateFips);
  const csvIds = new Set<string>();
  const meIndex =
    state === 'ME' && input.meLegislature !== undefined && input.meLegislature !== null
      ? indexMeLegislature(input.meLegislature)
      : null;
  const meConfirmedByPerson = new Map<string, MeChamberSeat>();
  const meMatchedSeats = new Set<string>();
  const meCountedVacancies = new Set<string>();
  for (const person of input.openStates) {
    const key = `openstates:${person.id}`;
    if (people.has(key)) {
      continue;
    }
    csvIds.add(person.id);
    counts.legislators += 1;
    const legRecord = input.legislature?.rows.get(person.id);
    const archiveSeat =
      legRecord !== undefined && legRecord.state === state
        ? resolveLegislatorArchiveSeat(legRecord, input.today)
        : null;
    const website = officialWebsite([...person.links, ...(legRecord?.links ?? [])]);
    people.set(key, {
      source_key: key,
      name: person.name,
      first_name: person.givenName,
      middle_name: null,
      last_name: person.familyName,
      suffix: null,
      party: partyOf(person.currentParty, input.parties),
      photo: null,
      website,
      roster_only: false,
      origin: { created_by: 'bundle', key, datasets: ['openstates'] },
    });
    const otherNames = (legRecord?.otherNames ?? []).filter((n) => n !== '');
    personSources.set(key, {
      person_key: key,
      bioguide: null,
      wikipedia_urls: [...wikipediaUrls(person)],
      wikidata_qid: person.wikidata ?? null,
      nickname_alias: null,
      ...(otherNames.length > 0 ? { other_names: otherNames.slice(0, 50) } : {}),
    });

    // Maine chamber daily member lists prove who sits today so confirmed members are never
    // dropped or marked term-ended when Open States archive dates roll over.
    let meConfirmedSeat: MeChamberSeat | null = null;
    if (meIndex !== null) {
      const candidateChamber: OpenStatesChamber =
        archiveSeat !== null && archiveSeat.kind !== 'expired'
          ? archiveSeat.chamber
          : person.currentChamber;
      const candidateDistrict =
        archiveSeat !== null && archiveSeat.kind !== 'expired'
          ? archiveSeat.district.trim()
          : person.currentDistrict.trim();
      const seatKey = `${candidateChamber}|${candidateDistrict}`;
      const meSeat = meIndex.bySeat.get(seatKey);
      if (meSeat !== undefined) {
        if (meSeat.vacant) {
          if (!meCountedVacancies.has(seatKey)) {
            meCountedVacancies.add(seatKey);
            counts.me_chamber_vacancies += 1;
          }
          continue;
        }
        if (meChamberSeatMatchesPerson(meSeat, person, legRecord)) {
          meConfirmedSeat = meSeat;
          meConfirmedByPerson.set(key, meSeat);
          meMatchedSeats.add(seatKey);
          counts.me_chamber_confirmed += 1;
          if (meSeat.profileUrl !== null) {
            const existingPerson = people.get(key);
            if (existingPerson !== undefined) {
              people.set(key, {
                ...existingPerson,
                website: existingPerson.website ?? meSeat.profileUrl,
              });
            }
          }
        } else if (archiveSeat?.kind === 'held' || archiveSeat?.kind === 'expired') {
          // Prior term ended and a different member now sits on the official chamber list.
          continue;
        }
      }
    }

    if (archiveSeat?.kind === 'expired' && meConfirmedSeat === null) {
      continue;
    }
    const effectiveChamber: OpenStatesChamber =
      meConfirmedSeat !== null
        ? meConfirmedSeat.chamber
        : archiveSeat !== null && archiveSeat.kind !== 'expired'
          ? archiveSeat.chamber
          : person.currentChamber;
    const effectiveDistrict =
      meConfirmedSeat !== null
        ? meConfirmedSeat.district
        : archiveSeat !== null && archiveSeat.kind !== 'expired'
          ? archiveSeat.district
          : person.currentDistrict;
    if (
      archiveSeat !== null &&
      archiveSeat.kind !== 'expired' &&
      (effectiveChamber !== person.currentChamber ||
        effectiveDistrict.trim() !== person.currentDistrict.trim())
    ) {
      counts.legislator_seat_corrected += 1;
    }
    const isHeldWithoutChamberConfirmation =
      archiveSeat?.kind === 'held' && meConfirmedSeat === null;
    if (isHeldWithoutChamberConfirmation) {
      counts.legislator_held_past_term_end += 1;
    }
    const confirmedArchiveTermEnd =
      archiveSeat !== null && archiveSeat.kind !== 'expired'
        ? meConfirmedSeat !== null &&
          archiveSeat.termEnd !== null &&
          archiveSeat.termEnd <= input.today
          ? null
          : archiveSeat.termEnd
        : null;
    holdings.set(key, {
      kind: 'openstates',
      id: person.id,
      chamber: effectiveChamber,
      district: effectiveDistrict,
      ...(archiveSeat !== null && archiveSeat.kind !== 'expired'
        ? {
            archiveSince: archiveSeat.since,
            archiveTermEnd: confirmedArchiveTermEnd,
            ...(isHeldWithoutChamberConfirmation ? { termEndedOn: archiveSeat.termEndedOn } : {}),
          }
        : {}),
    });
    const chamber = effectiveChamber === 'lower' ? 'lower' : 'upper';
    const layer = chamber === 'lower' ? 'sldl' : 'sldu';
    const mapped = mapper(chamber, effectiveDistrict);
    // A floterial district's key is the district key itself (PIPE-known-bodies step 2).
    const districtKey =
      mapped === null
        ? null
        : mapped.startsWith('sldl_union:')
          ? mapped
          : `tiger:${layer}:${mapped}`;
    if (districtKey === null || !(legislative.has(districtKey) || floterialKeys.has(districtKey))) {
      counts.legislator_unmapped += 1;
      continue;
    }
    mappedTo.set(districtKey, [...(mappedTo.get(districtKey) ?? []), key]);
  }
  if (meIndex !== null) {
    for (const [seatKey, meSeat] of meIndex.bySeat.entries()) {
      if (meSeat.vacant) {
        if (!meCountedVacancies.has(seatKey)) {
          meCountedVacancies.add(seatKey);
          counts.me_chamber_vacancies += 1;
        }
        continue;
      }
      if (meMatchedSeats.has(seatKey) || meSeat.name === null) continue;
      const layer = meSeat.chamber === 'lower' ? 'sldl' : 'sldu';
      const mapped = mapper(meSeat.chamber, meSeat.district);
      const districtKey =
        mapped === null
          ? null
          : mapped.startsWith('sldl_union:')
            ? mapped
            : `tiger:${layer}:${mapped}`;
      if (
        districtKey === null ||
        !(legislative.has(districtKey) || floterialKeys.has(districtKey)) ||
        (mappedTo.get(districtKey)?.length ?? 0) > 0
      ) {
        continue;
      }
      const key = `me-legislature:${meSeat.chamber}-${meSeat.district}`;
      if (people.has(key)) continue;
      const parts = meSeat.name.split(/\s+/u);
      people.set(key, {
        source_key: key,
        name: meSeat.name,
        first_name: parts[0] ?? null,
        middle_name: null,
        last_name: parts.length > 1 ? (parts[parts.length - 1] ?? null) : null,
        suffix: null,
        party: meSeat.party !== null ? partyOf(meSeat.party, input.parties) : null,
        photo: null,
        website: meSeat.profileUrl,
        roster_only: false,
        origin: { created_by: 'bundle', key, datasets: ['me-legislature-members'] },
      });
      meConfirmedByPerson.set(key, meSeat);
      meMatchedSeats.add(seatKey);
      counts.me_chamber_confirmed += 1;
      mappedTo.set(districtKey, [key]);
    }
  }
  if (input.legislature !== null && input.legislature !== undefined) {
    for (const record of input.legislature.rows.values()) {
      if (record.state !== state || csvIds.has(record.id)) continue;
      if (resolveLegislatorArchiveSeat(record, input.today)?.kind === 'current') {
        counts.legislator_archive_only_current += 1;
      }
    }
  }
  // Open pull requests on openstates/people act strictly as a second-record early signal;
  // they never create, rename, replace, or retire any person or officeholder on their own.
  const primaryLegislatorChanges =
    counts.legislator_seat_corrected +
    counts.legislator_held_past_term_end +
    counts.legislator_archive_only_current;
  const pullCorroboration = corroborateWithOpenStatesPulls(
    state,
    primaryLegislatorChanges,
    input.openStatesPulls,
  );
  counts.openstates_open_pr_signals = pullCorroboration.pullSignals;
  counts.openstates_open_pr_corroborated = pullCorroboration.corroborated ? 1 : 0;

  // The legislative offices.
  const drafts: OfficeDraft[] = [];
  const positions = housePositions(input);
  const proofs = legislativeProofs(input);
  for (const [districtKey, { layer, district }] of sortBy(
    [...legislative.entries()],
    ([key]) => key,
  )) {
    const typeId = LEGISLATIVE_LAYERS[layer];
    const label = districtLabel(geoidOf(districtKey, layer));
    const holders = mappedTo.get(districtKey) ?? [];
    const index = chambers.findIndex((entry) => entry.office_type === typeId);
    const entry = chambers[index];
    const common = {
      typeId,
      districtKey,
      population: district.population,
    };
    if (template === null || entry === undefined) {
      drafts.push({
        ...common,
        identity: officeIdentity(jurisdictionKey, typeId, districtKey),
        title: district.name,
        seats: Math.max(1, holders.length),
        partisan: null,
        termYears: null,
        termLimitTerms: null,
        pay: NO_PAY,
        schedule: null,
        trackSet: null,
        stagger: [],
        staggerGroup: null,
        fieldMeta: {},
        powers: defaultPowers(input.relevanceDefaults, typeId),
        templateSeats: null,
        holders,
        termStart: null,
      });
      continue;
    }
    const base = `legislature.${String(index)}`;
    const partisan = citedValue(template, `${base}.partisan`, entry.partisan);
    const termYears = citedValue(template, `${base}.term_years`, entry.term_years);
    const termLimit = citedValue(template, `${base}.term_limit_terms`, entry.term_limit_terms);
    const pay = payColumns(input.state, input.today, template, base, entry);
    const fieldMeta: FieldMetaMap = { ...pay.fieldMeta };
    if (partisan.meta !== null) fieldMeta['partisan'] = partisan.meta;
    if (termYears.meta !== null) fieldMeta['term_years'] = termYears.meta;
    if (termLimit.meta !== null) fieldMeta['term_limit_terms'] = termLimit.meta;
    const group = matchGroup(entry, label);
    if (group === null) {
      counts.district_group_unmatched += 1;
    }
    const powers = chamberPowers(template, base, entry, input.relevanceDefaults);
    const termStart = chamberTermStart(template, base, entry);
    const perDistrict = entry.seats_per_district;
    // A district seats_by_district names takes its item's count (PIPE-known-bodies step 3).
    const itemIndex = (entry.seats_by_district ?? []).findIndex((item) =>
      item.districts.includes(label),
    );
    const item = entry.seats_by_district?.[itemIndex];
    const countPath =
      item === undefined
        ? `${base}.seats_per_district.count`
        : `${base}.seats_by_district.${String(itemIndex)}.count`;
    const count = item?.count.value ?? perDistrict?.count.value ?? null;
    const arrangement = perDistrict?.arrangement ?? 'together';
    const templateSeats =
      count !== null &&
      (item !== undefined || perDistrict !== null) &&
      citedConfidence(template, countPath) === 'medium'
        ? count
        : null;
    const office = (
      typePart: string,
      seats: number,
      title: string,
      officeHolders: readonly string[],
    ): OfficeDraft => ({
      ...common,
      identity: officeIdentity(jurisdictionKey, typePart, districtKey),
      title,
      seats,
      partisan: partisan.value,
      termYears: termYears.value,
      termLimitTerms: termLimit.value,
      pay: pay.columns,
      schedule: entry.schedule,
      trackSet: entry.track_set,
      stagger: staggerOf(group, seats),
      staggerGroup: group?.group ?? null,
      fieldMeta,
      powers,
      templateSeats,
      holders: officeHolders,
      termStart,
    });
    if (count === null || count === 1) {
      drafts.push(office(typeId, 1, fillTitle(entry.title, { label }), holders));
    } else if (arrangement === 'together') {
      drafts.push(office(typeId, count, fillTitle(entry.title, { label }), holders));
    } else {
      let placed = 0;
      const pattern = perDistrict?.position_label_pattern ?? null;
      const supported =
        typeId === 'state-house' &&
        count === 2 &&
        entry.title.includes('{position}') &&
        ((state === 'ID' && pattern === 'Position {letter}') ||
          (state === 'WA' && pattern === 'Position {n}'));
      for (let n = 1; n <= count; n += 1) {
        const position = pattern === null ? String(n) : fillLabel(pattern, n);
        const claim = supported ? positions.get(`${districtKey}|${position}`) : null;
        const matched = claim && holders.includes(claim.person) ? claim : null;
        if (matched) placed++;
        drafts.push({
          ...office(
            `${typeId}:position-${String(n)}`,
            1,
            fillTitle(entry.title, { label, position }),
            matched ? [matched.person] : [],
          ),
          ...(matched ? { positionProof: matched.proof } : {}),
        });
      }
      counts.holder_position_unknown += holders.length - placed;
    }
  }

  // Floterial offices and districts: each item one more House office on its own district. A
  // component keeps its own office and count.
  const floterialDistricts: BDistrict[] = [];
  const unions: { key: string; componentKeys: string[] }[] = [];
  if (template !== null && house !== undefined) {
    const base = `legislature.${String(houseIndex)}`;
    const partisan = citedValue(template, `${base}.partisan`, house.partisan);
    const termYears = citedValue(template, `${base}.term_years`, house.term_years);
    const termLimit = citedValue(template, `${base}.term_limit_terms`, house.term_limit_terms);
    const pay = payColumns(input.state, input.today, template, base, house);
    const powers = chamberPowers(template, base, house, input.relevanceDefaults);
    for (const { key, item, index, components } of floterials) {
      const countPath = `${base}.floterial_districts.${String(index)}.count`;
      const fieldMeta: FieldMetaMap = {
        ...pay.fieldMeta,
        seats: citedMeta(template, countPath, item.count),
      };
      if (partisan.meta !== null) fieldMeta['partisan'] = partisan.meta;
      if (termYears.meta !== null) fieldMeta['term_years'] = termYears.meta;
      if (termLimit.meta !== null) fieldMeta['term_limit_terms'] = termLimit.meta;
      const group = matchFloterialGroup(house, item.label);
      if (group === null) {
        counts.district_group_unmatched += 1;
      }
      const title = fillTitle(house.title, { label: item.label });
      const population = summedPopulation(components);
      const componentKeys = components.map((d) => d.source_key);
      const seats = item.count.value;
      drafts.push({
        identity: officeIdentity(jurisdictionKey, 'state-house', key),
        typeId: 'state-house',
        districtKey: key,
        title,
        seats,
        partisan: partisan.value,
        termYears: termYears.value,
        termLimitTerms: termLimit.value,
        pay: pay.columns,
        schedule: house.schedule,
        trackSet: house.track_set,
        stagger: staggerOf(group, seats),
        staggerGroup: group?.group ?? null,
        fieldMeta,
        powers,
        templateSeats: citedConfidence(template, countPath) === 'medium' ? seats : null,
        population: population.population,
        holders: mappedTo.get(key) ?? [],
        termStart: chamberTermStart(template, base, house),
      });
      floterialDistricts.push(
        BDistrictSchema.parse({
          source_key: key,
          jurisdiction_key: jurisdictionKey,
          name: title,
          level: 'state',
          geometry_quality: 'exact',
          geom_hash: provisionalHash(componentKeys),
          population: population.population,
          population_18: population.population_18,
          lean: null,
          lean_basis: null,
          field_meta: population.field_meta,
        } satisfies BDistrict),
      );
      unions.push({ key, componentKeys });
    }
  }

  // Congress.
  const houseDistricts = sortBy(
    input.districts.filter(
      (d) => d.source_key.startsWith('tiger:cd:') && !geoidOf(d.source_key, 'cd').endsWith('ZZ'),
    ),
    (d) => d.source_key,
  );
  const houseKeys = new Set(houseDistricts.map((d) => d.source_key));
  // Open States archive root `settings.yml` vacancies for this state (state legislative + US House).
  const openStatesVacancyBySeat = new Map<string, OpenStatesVacancy>();
  if (input.openStatesVacancies !== undefined && input.openStatesVacancies !== null) {
    for (const vacancy of input.openStatesVacancies.rows) {
      if (vacancy.state !== state) continue;
      let typeId: string | null = null;
      let districtKey: string | null = null;
      if (vacancy.level === 'state') {
        const chamber = vacancy.chamber === 'lower' ? 'lower' : 'upper';
        const layer = chamber === 'lower' ? 'sldl' : 'sldu';
        typeId = LEGISLATIVE_LAYERS[layer];
        const mapped = mapper(chamber, vacancy.district);
        const candidate =
          mapped === null
            ? null
            : mapped.startsWith('sldl_union:')
              ? mapped
              : `tiger:${layer}:${mapped}`;
        if (candidate !== null && (legislative.has(candidate) || floterialKeys.has(candidate))) {
          districtKey = candidate;
        }
      } else if (vacancy.chamber === 'lower' && vacancy.houseDistrictCode !== null) {
        typeId = 'us-house';
        let candidate: string | null = `tiger:cd:${stateFips}${vacancy.houseDistrictCode}`;
        if (!houseKeys.has(candidate)) {
          candidate =
            vacancy.houseDistrictCode === '00' && houseDistricts.length === 1
              ? (houseDistricts[0]?.source_key ?? null)
              : null;
        }
        if (candidate !== null && houseKeys.has(candidate)) {
          districtKey = candidate;
        }
      }
      if (typeId === null || districtKey === null) {
        counts.openstates_vacancies_unmapped += 1;
        continue;
      }
      const seatKey = `${typeId}|${districtKey}`;
      const existing = openStatesVacancyBySeat.get(seatKey);
      if (existing === undefined || vacancy.vacantUntil > existing.vacantUntil) {
        openStatesVacancyBySeat.set(seatKey, vacancy);
      }
    }
  }

  const houseHolders = new Map<string, string[]>();
  const senateHolders = new Map<1 | 2 | 3, string[]>();
  for (const member of input.legislators) {
    const key = `bioguide:${member.bioguide}`;
    if (people.has(key)) {
      continue;
    }
    counts.members += 1;
    people.set(key, {
      source_key: key,
      name: member.fullName,
      first_name: member.firstName === '' ? null : member.firstName,
      middle_name: member.middleName,
      last_name: member.lastName,
      suffix: member.suffix,
      party: partyOf(member.party, input.parties),
      photo: null,
      website: officialCongressUrl(member.url),
      roster_only: false,
      origin: { created_by: 'bundle', key, datasets: ['congress-legislators'] },
    });
    holdings.set(key, { kind: 'congress', bioguide: member.bioguide });
    personSources.set(key, {
      person_key: key,
      bioguide: member.bioguide,
      wikipedia_urls: [...congressWikipedia(member.wikipediaTitle)],
      wikidata_qid: null,
      nickname_alias:
        member.nickname === null ? null : `${member.nickname} ${member.lastName}`.slice(0, 200),
    });
    if (member.type === 'sen') {
      if (member.senateClass === null) {
        counts.member_unmapped += 1;
        continue;
      }
      senateHolders.set(member.senateClass, [
        ...(senateHolders.get(member.senateClass) ?? []),
        key,
      ]);
      continue;
    }
    let districtKey: string | null =
      member.district === null
        ? null
        : `tiger:cd:${stateFips}${String(member.district).padStart(2, '0')}`;
    if (districtKey === null || !houseKeys.has(districtKey)) {
      // An at-large seat or a delegate maps to the state's one feature, whatever its code.
      districtKey = houseDistricts.length === 1 ? (houseDistricts[0]?.source_key ?? null) : null;
    }
    if (districtKey === null) {
      counts.member_unmapped += 1;
      continue;
    }
    houseHolders.set(districtKey, [...(houseHolders.get(districtKey) ?? []), key]);
  }

  const congressTermStart: TermStartNode = {
    node: CONGRESS_TERM_START,
    mark: input.federalMarks.term_start,
  };
  const houseFields = federalEntryFields(template, 'us_house');
  const housePay = congressPay(CONGRESS_PAY['us-house'], input.federalMarks.house_pay);
  const houseTermNode = state === 'PR' ? PR_RESIDENT_COMMISSIONER_TERM : HOUSE_TERM;
  for (const district of houseDistricts) {
    drafts.push({
      identity: officeIdentity(jurisdictionKey, 'us-house', district.source_key),
      typeId: 'us-house',
      districtKey: district.source_key,
      title: `U.S. Representative, ${district.name}`,
      seats: 1,
      partisan: houseFields.partisan,
      termYears: houseTermNode.value,
      termLimitTerms: null,
      pay: housePay.columns,
      schedule: houseFields.schedule,
      trackSet: houseFields.trackSet,
      stagger: [],
      staggerGroup: null,
      fieldMeta: {
        ...houseFields.fieldMeta,
        ...housePay.fieldMeta,
        term_years: federalTermMeta(houseTermNode, input.federalMarks.house, input.now),
      },
      powers: defaultPowers(input.relevanceDefaults, 'us-house'),
      templateSeats: null,
      population: district.population,
      holders: houseHolders.get(district.source_key) ?? [],
      termStart: congressTermStart,
    });
  }

  const stateDistrict = input.districts.find((d) => d.source_key === `tiger:state:${stateFips}`);
  const senateFields = federalEntryFields(template, 'us_senate');
  const senatePay = congressPay(CONGRESS_PAY['us-senate'], input.federalMarks.senate_pay);
  const configuredSenateClasses =
    stateDistrict !== undefined &&
    (houseDistricts.length > 0 || senateHolders.size > 0 || input.legislators.length > 0)
      ? senateClassesOfState(state)
      : null;
  const senateClasses =
    configuredSenateClasses ??
    ([1, 2, 3] as const).filter((senateClass) => senateHolders.has(senateClass));
  for (const senateClass of senateClasses) {
    const holders = senateHolders.get(senateClass) ?? [];
    const districtKey = `tiger:state:${stateFips}`;
    drafts.push({
      identity: officeIdentity(
        jurisdictionKey,
        `us-senate:class-${String(senateClass)}`,
        districtKey,
      ),
      typeId: 'us-senate',
      districtKey,
      title: `U.S. Senator, Class ${String(senateClass)}`,
      seats: 1,
      partisan: senateFields.partisan,
      termYears: SENATE_TERM.value,
      termLimitTerms: null,
      pay: senatePay.columns,
      schedule: senateFields.schedule,
      trackSet: senateFields.trackSet,
      stagger: [{ group: 'A', seats: 1, every: 6, first: SENATE_CLASS_FIRST[senateClass] }],
      staggerGroup: 'A',
      fieldMeta: {
        ...senateFields.fieldMeta,
        ...senatePay.fieldMeta,
        term_years: federalTermMeta(SENATE_TERM, input.federalMarks.senate, input.now),
      },
      powers: defaultPowers(input.relevanceDefaults, 'us-senate'),
      templateSeats: null,
      population: stateDistrict?.population ?? null,
      holders,
      termStart: congressTermStart,
    });
  }

  // Slugs: all of the state's requests in one call each.
  const officeSlugs = input.assignSlugs(
    drafts.map((d) => ({
      identity: d.identity,
      base: officeSlugBase(state, input.stateName, d.title),
    })),
  );
  const personSlugs = input.assignPersonSlugs(
    [...people.values()].map((p) => ({
      identity: p.source_key,
      base: personSlug(p.name, p.source_key),
    })),
  );

  // Per-(state, chamber) legislative start dates and per-(state, chamber, district) latest start
  // date in the Open States archive that have begun by `input.today`. Used to verify that a
  // chamber has genuinely turned over (reaching ~half its prior-turnover new starts, or passing a
  // bounded grace window after the first new start) rather than clearing on a couple of stray
  // early entries, and to detect over-capacity districts with a newer member.
  const chamberStarts = new Map<
    string,
    { readonly personId: string; readonly startDate: string }[]
  >();
  const chamberPeople = new Map<string, Set<string>>();
  const districtLatestStart = new Map<string, string>();
  if (input.legislature !== null && input.legislature !== undefined) {
    for (const person of input.legislature.rows.values()) {
      if (person.state !== state) {
        continue;
      }
      for (const role of person.roles) {
        if (!isLegislativeRole(role.type)) {
          continue;
        }
        const chamber = archiveChamber(role.type);
        if (chamber === null) {
          continue;
        }
        const chamberKey = `${state}|${chamber}`;
        const members = chamberPeople.get(chamberKey) ?? new Set<string>();
        members.add(person.id);
        chamberPeople.set(chamberKey, members);
        if (role.startDate === null || role.startDate > input.today) {
          continue;
        }
        const starts = chamberStarts.get(chamberKey) ?? [];
        starts.push({ personId: person.id, startDate: role.startDate });
        chamberStarts.set(chamberKey, starts);
        const roleDistrict = role.district?.trim() ?? '';
        if (roleDistrict !== '') {
          const districtKey = `${state}|${chamber}|${roleDistrict}`;
          const prevDistrict = districtLatestStart.get(districtKey);
          if (prevDistrict === undefined || role.startDate > prevDistrict) {
            districtLatestStart.set(districtKey, role.startDate);
          }
        }
      }
    }
  }

  const chamberTurnedOverCache = new Map<string, boolean>();
  const hasChamberTurnedOver = (
    chamberKey: string,
    handoverDate: string,
    cadenceYears: number,
  ): boolean => {
    const cacheKey = `${chamberKey}|${handoverDate}|${String(cadenceYears)}`;
    const cached = chamberTurnedOverCache.get(cacheKey);
    if (cached !== undefined) {
      return cached;
    }
    const entries = chamberStarts.get(chamberKey) ?? [];
    const newPeople = new Set<string>();
    let firstNewStart: string | null = null;
    for (const entry of entries) {
      if (entry.startDate >= handoverDate && entry.startDate <= input.today) {
        newPeople.add(entry.personId);
        if (firstNewStart === null || entry.startDate < firstNewStart) {
          firstNewStart = entry.startDate;
        }
      }
    }
    if (newPeople.size === 0) {
      chamberTurnedOverCache.set(cacheKey, false);
      return false;
    }
    const priorApprox = shiftIsoYears(handoverDate, -cadenceYears);
    const priorWindowStart = addIsoDays(priorApprox, -45);
    const priorWindowMax = addIsoDays(priorApprox, 180);
    const priorWindowEnd = priorWindowMax < handoverDate ? priorWindowMax : handoverDate;
    const priorPeople = new Set<string>();
    for (const entry of entries) {
      if (entry.startDate >= priorWindowStart && entry.startDate < priorWindowEnd) {
        priorPeople.add(entry.personId);
      }
    }
    const requiredStarts =
      priorPeople.size > 0
        ? Math.max(1, Math.ceil(priorPeople.size / 2))
        : Math.max(1, Math.ceil((chamberPeople.get(chamberKey)?.size ?? 0) / 10));
    const reachedThreshold = newPeople.size >= requiredStarts;
    const pastGraceWindow =
      firstNewStart !== null &&
      isoDayNumber(input.today) - isoDayNumber(firstNewStart) >= CHAMBER_TURNOVER_GRACE_DAYS;
    const result = reachedThreshold || pastGraceWindow;
    chamberTurnedOverCache.set(cacheKey, result);
    return result;
  };

  // Total modeled seats and distinct holders per (office type, district) across all drafts so
  // positioned multi-member districts (multiple 1-seat drafts sharing one district, such as WA
  // House positions) count together as one multi-member district.
  const seatsByDistrict = new Map<string, number>();
  const holdersByDistrict = new Map<string, Set<string>>();
  for (const draft of drafts) {
    const key = `${draft.typeId}|${draft.districtKey}`;
    seatsByDistrict.set(key, (seatsByDistrict.get(key) ?? 0) + draft.seats);
    const districtHolders = holdersByDistrict.get(key) ?? new Set<string>();
    for (const personKey of draft.holders) {
      if (personSlugs.has(personKey)) {
        districtHolders.add(personKey);
      }
    }
    holdersByDistrict.set(key, districtHolders);
  }

  const offices: BOffice[] = [];
  const officePowers: BOfficePower[] = [];
  const officeholders: BOfficeholder[] = [];
  const officeRefs: OfficeRefRow[] = [];
  const conflicts: ConflictRow[] = [];
  const seatVacancies: KnownSeatVacancyRow[] = [];
  const federalPending: { ref: OfficeRefRow; contests: readonly WindowContest[] }[] = [];
  for (const draft of drafts) {
    const slug = officeSlugs.get(draft.identity);
    if (slug === undefined) {
      continue;
    }
    const ref = OfficeRefRowSchema.parse({
      slug,
      identity: draft.identity,
      origin: 's02-known',
      template_key: null,
      office_type_id: draft.typeId,
      jurisdiction_key: jurisdictionKey,
      jurisdiction_kind: 'state',
      district_key: draft.districtKey,
      county_geoid: null,
      party: null,
      party_selection: null,
      partisan: draft.partisan,
      schedule: draft.schedule,
      track_set: draft.trackSet,
      stagger: [...draft.stagger],
      stagger_group: draft.staggerGroup,
      seats: draft.seats,
      body_size: null,
      term_years: draft.termYears,
      pay_annual_cents: payForRules(
        draft.pay.pay_annual_cents,
        draft.fieldMeta['pay_annual_cents']?.source_url,
      ),
      pay_range: null,
      template_seats: draft.templateSeats,
      population: draft.population,
      ...(draft.termStart === null ? {} : { term_start: draft.termStart.node.value }),
    } satisfies OfficeRefRow);
    // Without a rules module a congressional office takes its regular generals (step 4a).
    const congressional = federalOfficeOf(ref);
    const federal = rules === null ? congressional : null;
    const contests =
      federal !== null
        ? federalContests(federal, input.today)
        : rules !== null && ref.schedule !== null && ref.track_set !== null
          ? contestsInWindow(ref, state, rules, input.today)
          : [];
    // The successor's election, for the check of each holder's term end (O-D).
    const termStart = draft.termStart;
    const isPartialStaggeredDistrict =
      draft.seats > 1 &&
      draft.stagger.length > 0 &&
      draft.stagger.some((group) => group.seats < draft.seats);
    let successor =
      termStart === null
        ? null
        : congressional !== null
          ? {
              electionYear: successorElectionYear(congressional, termStart.node.value, input.today),
              electionDate: null,
            }
          : successorContestOf(contests, termStart.node.value, input.today);
    if (
      successor === null &&
      termStart !== null &&
      congressional === null &&
      rules !== null &&
      ref.schedule !== null &&
      ref.track_set !== null
    ) {
      const beyond = nextScheduledContest(ref, state, rules, input.today);
      if (beyond !== null) {
        successor = successorContestOf([beyond], termStart.node.value, input.today);
      }
    }
    const rule: HolderDateRule | null =
      termStart === null || successor === null || isPartialStaggeredDistrict
        ? null
        : {
            ...termStart,
            electionYear: successor.electionYear,
            electionDate: successor.electionDate,
          };
    const lastHandover =
      congressional === null && termStart !== null
        ? latestHandoverOnOrBefore(contests, termStart.node.value, input.today)
        : null;
    if (federal !== null) {
      federalPending.push({ ref, contests });
    }
    const next = nextElecting(contests, input.today);
    const chamberLinks = chamberPageFields(state, draft.typeId, input.chamberPages);
    officeRefs.push(ref);
    offices.push(
      BOfficeSchema.parse({
        source_key: slug,
        slug,
        jurisdiction_key: jurisdictionKey,
        district_key: draft.districtKey,
        office_type_id: draft.typeId,
        title: draft.title,
        placeholder: false,
        seats: draft.seats,
        body_size: null,
        seats_up_next: next?.seatsUp ?? null,
        vacant_seats_up_next: null,
        term_years: draft.termYears,
        term_limit_terms: draft.termLimitTerms,
        partisan: draft.partisan,
        party_selection: null,
        electorate: null,
        ...draft.pay,
        pay_change_note: null,
        pay_max_cents: null,
        pay_max_period: null,
        pay_max_annual_cents: null,
        benefits: null,
        hours_per_week: null,
        full_time: null,
        meeting_times: null,
        fits_day_job: null,
        filing_fee_cents: null,
        signatures_required: null,
        where_to_file: null,
        eligibility:
          congressional === null
            ? chamberEligibility(template, draft.typeId, draft.identity)
            : congressEligibility(congressional.officeTypeId, input.federalMarks),
        ...(chamberLinks.body_page_url !== undefined
          ? { body_page_url: chamberLinks.body_page_url }
          : {}),
        ...(chamberLinks.contact_url !== undefined
          ? { contact_url: chamberLinks.contact_url }
          : {}),
        field_meta: { ...draft.fieldMeta, ...chamberLinks.fieldMeta },
      } satisfies BOffice),
    );
    for (const power of draft.powers) {
      officePowers.push(
        BOfficePowerSchema.parse({
          source_key: `${slug}|${power.power_id}`,
          office_key: slug,
          ...power,
        } satisfies BOfficePower),
      );
    }
    const openStatesVacancy = openStatesVacancyBySeat.get(`${draft.typeId}|${draft.districtKey}`);
    const clerkDistrictVacancy =
      draft.typeId === 'us-house' &&
      clerkState !== null &&
      clerkState.accepted &&
      input.clerkHouse !== undefined &&
      input.clerkHouse !== null
        ? clerkVacancyForDistrict(clerkState, state, draft.districtKey, houseDistricts.length)
        : undefined;
    const clerkVacatedOn =
      clerkDistrictVacancy !== undefined &&
      clerkDistrictVacancy.vacatedOn !== null &&
      clerkDistrictVacancy.vacatedOn <= input.today
        ? clerkDistrictVacancy.vacatedOn
        : null;

    // When `settings.yml` actively marks a single-seat office vacant (`today < vacantUntil`),
    // suppress stale/held holders so the seat is empty rather than keeping a departed member seated.
    let effectiveHolders: readonly string[] = draft.holders;
    if (
      openStatesVacancy !== undefined &&
      input.today < openStatesVacancy.vacantUntil &&
      draft.seats === 1 &&
      draft.holders.length > 0
    ) {
      counts.openstates_vacancies_stale_holder_suppressed += draft.holders.length;
      effectiveHolders = [];
    }

    if (
      openStatesVacancy !== undefined &&
      input.openStatesVacancies !== undefined &&
      input.openStatesVacancies !== null
    ) {
      if (input.today < openStatesVacancy.vacantUntil) {
        seatVacancies.push(
          KnownSeatVacancyRowSchema.parse({
            office_key: slug,
            source: 'openstates-settings',
            status: 'vacant',
            vacated_on: clerkVacatedOn,
            vacant_until: openStatesVacancy.vacantUntil,
            source_url: OPENSTATES_SETTINGS_URL,
            checked_at: input.openStatesVacancies.checkedAt,
          }),
        );
        counts.openstates_vacancies_active += 1;
      } else if (effectiveHolders.length === 0) {
        // `vacant_until` has passed with no seated replacement: open a review question, never auto-fill.
        seatVacancies.push(
          KnownSeatVacancyRowSchema.parse({
            office_key: slug,
            source: 'openstates-settings',
            status: 'review_due',
            vacated_on: clerkVacatedOn,
            vacant_until: openStatesVacancy.vacantUntil,
            source_url: OPENSTATES_SETTINGS_URL,
            checked_at: input.openStatesVacancies.checkedAt,
          }),
        );
        counts.openstates_vacancies_expired_review += 1;
      }
    } else if (
      clerkVacatedOn !== null &&
      effectiveHolders.length === 0 &&
      input.clerkHouse !== undefined &&
      input.clerkHouse !== null
    ) {
      seatVacancies.push(
        KnownSeatVacancyRowSchema.parse({
          office_key: slug,
          source: 'house-clerk-members',
          status: 'vacant',
          vacated_on: clerkVacatedOn,
          vacant_until: null,
          source_url: CLERK_MEMBERS_URL,
          checked_at: input.clerkHouse.checkedAt,
        }),
      );
      counts.house_clerk_vacancies += 1;
    }

    const isSingleSeatLegislativeDistrict =
      congressional === null &&
      draft.seats === 1 &&
      (seatsByDistrict.get(`${draft.typeId}|${draft.districtKey}`) ?? 0) === 1;
    if (isSingleSeatLegislativeDistrict && lastHandover !== null && effectiveHolders.length > 1) {
      // Group active Open States holdings by (state, chamber, district): when a newer member has
      // begun in a single-seat district, drop any older predecessor without a newer start so two
      // people do not sit in the same single-member district.
      const districtsWithNewerHolder = new Set<string>();
      for (const personKey of effectiveHolders) {
        if (!personSlugs.has(personKey)) {
          continue;
        }
        const holding = holdings.get(personKey);
        if (
          holding !== undefined &&
          holding.kind === 'openstates' &&
          (holding.termEndedOn ?? null) === null &&
          legislatorHasRoleStartOnOrAfter(
            input.legislature?.rows.get(holding.id),
            state,
            holding.chamber,
            holding.district,
            lastHandover.handoverDate,
            input.today,
          )
        ) {
          districtsWithNewerHolder.add(`${state}|${holding.chamber}|${holding.district.trim()}`);
        }
      }
      if (districtsWithNewerHolder.size > 0) {
        effectiveHolders = effectiveHolders.filter((personKey) => {
          const holding = holdings.get(personKey);
          if (holding === undefined || holding.kind !== 'openstates') {
            return true;
          }
          const osDistrictKey = `${state}|${holding.chamber}|${holding.district.trim()}`;
          if (!districtsWithNewerHolder.has(osDistrictKey)) {
            return true;
          }
          if (
            legislatorHasNewTermProof(
              input.legislature?.rows.get(holding.id),
              state,
              holding.chamber,
              holding.district,
              lastHandover.handoverDate,
            )
          ) {
            return true;
          }
          if ((holding.termEndedOn ?? null) !== null) {
            counts.legislator_held_past_term_end -= 1;
          }
          return false;
        });
      }
    }
    if (effectiveHolders.length > draft.seats) {
      counts.holders_exceed_seats += 1;
      // Newly mapped named districts can have several representatives. A disputed
      // capacity cannot resolve which people hold the modeled seats.
      if (
        (state === 'VT' || state === 'NH') &&
        (draft.typeId === 'state-house' || draft.typeId === 'state-senate')
      )
        continue;
    }
    for (const personKey of effectiveHolders) {
      if (!personSlugs.has(personKey)) {
        continue;
      }
      const meSeatProof = meConfirmedByPerson.get(personKey);
      const rosterProof: FieldMetaRow | undefined =
        meSeatProof !== undefined && meIndex !== null
          ? {
              source_url: meSeatProof.sourceUrl,
              quote: meSeatProof.quote,
              confidence: 'high',
              checked_at: meIndex.checkedAt,
            }
          : (draft.positionProof ??
            (effectiveHolders.length <= draft.seats ? proofs.get(personKey) : undefined));
      // The officeholder key keeps its empty third part when `since` is known (02 1.3).
      const sourceKey = `${slug}|${personKey}|`;
      const holding = holdings.get(personKey);
      let dateSource = datasetDates(holding, input);
      let extraSinceEvidence: Evidence | undefined;
      let holderUntil: string | null = null;
      let coTermLimited: boolean | null = null;
      let coTermLimitedMeta: FieldMetaRow | null = null;

      // House Clerk MemberData.xml: sworn-in dates and mid-term vacancies (gated on Congress number).
      if (
        holding !== undefined &&
        holding.kind === 'congress' &&
        draft.typeId === 'us-house' &&
        clerkState !== null &&
        clerkState.accepted &&
        input.clerkHouse !== undefined &&
        input.clerkHouse !== null
      ) {
        const clerkSworn = clerkState.swornByBioguide.get(holding.bioguide);
        if (clerkSworn !== undefined && clerkSworn.state === state) {
          const clerkQuote = `MemberData.xml ${clerkSworn.stateDistrict}, bioguide ${holding.bioguide}, sworn-date ${clerkSworn.swornDate}`;
          if (dateSource === null) {
            dateSource = {
              since: clerkSworn.swornDate,
              termEnd: null,
              sourceUrl: CLERK_MEMBERS_URL,
              sinceQuote: clerkQuote,
              termEndQuote: '',
              checkedAt: input.clerkHouse.checkedAt,
            };
            counts.house_clerk_sworn += 1;
          } else if (dateSource.since === null || dateSource.since === clerkSworn.swornDate) {
            extraSinceEvidence = {
              kind: 'dataset',
              value: clerkSworn.swornDate,
              source_url: CLERK_MEMBERS_URL,
              quote: clerkQuote,
              rule_citation: null,
              checked_at: input.clerkHouse.checkedAt,
            };
            counts.house_clerk_sworn += 1;
          }
        }
        const clerkVacancy =
          clerkState.vacanciesByPredecessor.get(holding.bioguide) ?? clerkDistrictVacancy;
        if (
          clerkVacancy !== undefined &&
          clerkVacancy.vacatedOn !== null &&
          clerkVacancy.vacatedOn <= input.today &&
          (clerkVacancy.predecessorBioguide === null ||
            clerkVacancy.predecessorBioguide === holding.bioguide)
        ) {
          holderUntil = clerkVacancy.vacatedOn;
          counts.house_clerk_vacancies += 1;
          const departed = people.get(personKey);
          if (departed !== undefined && departed.website !== null) {
            people.set(personKey, { ...departed, website: null });
          }
        }
      }

      // Colorado General Assembly term-limits publications: sworn-in date and term-limit year.
      if (
        state === 'CO' &&
        holding !== undefined &&
        holding.kind === 'openstates' &&
        (holding.chamber === 'upper' || holding.chamber === 'lower') &&
        input.coTermLimits !== undefined &&
        input.coTermLimits !== null &&
        coTermLimitBySeat.size > 0
      ) {
        const coRow = coTermLimitBySeat.get(`${holding.chamber}|${holding.district.trim()}`);
        if (coRow !== undefined && coMemberMatchesPerson(coRow, people.get(personKey))) {
          const chamberLabel = coRow.chamber === 'upper' ? 'Senate' : 'House';
          let enriched = false;
          if (coRow.swornIn !== null) {
            const swornQuote = `Colorado ${chamberLabel} District ${coRow.district}, sworn in ${coRow.swornIn}`;
            if (dateSource === null) {
              dateSource = {
                since: coRow.swornIn,
                termEnd: null,
                sourceUrl: coRow.sourceUrl,
                sinceQuote: swornQuote,
                termEndQuote: '',
                checkedAt: input.coTermLimits.checkedAt,
              };
              enriched = true;
            } else if (dateSource.since === null || dateSource.since === coRow.swornIn) {
              extraSinceEvidence = {
                kind: 'dataset',
                value: coRow.swornIn,
                source_url: coRow.sourceUrl,
                quote: swornQuote,
                rule_citation: null,
                checked_at: input.coTermLimits.checkedAt,
              };
              enriched = true;
            }
          }
          if (coRow.termLimitYear !== null) {
            const targetElectionYear =
              next !== null
                ? Number(next.date.slice(0, 4))
                : coRow.nextElectionYear !== null
                  ? coRow.nextElectionYear
                  : (successor?.electionYear ?? null);
            if (targetElectionYear !== null) {
              coTermLimited = coRow.termLimitYear <= targetElectionYear;
              coTermLimitedMeta = {
                source_url: coRow.sourceUrl,
                quote: `Colorado ${chamberLabel} District ${coRow.district}, sworn in ${coRow.swornIn ?? 'unknown'}, term limit ${String(coRow.termLimitYear)}`,
                confidence: 'medium',
                checked_at: input.coTermLimits.checkedAt,
                rule_citation: CO_LEGISLATURE_TERM_LIMIT_CITATION,
              };
              enriched = true;
            }
          }
          if (enriched) {
            counts.co_term_limits_applied += 1;
          }
        }
      }

      const archiveEndedOn =
        holderUntil === null && holding !== undefined && holding.kind === 'openstates'
          ? (holding.termEndedOn ?? null)
          : null;
      const daysSinceHandover =
        lastHandover === null
          ? null
          : isoDayNumber(input.today) - isoDayNumber(lastHandover.handoverDate);
      const cadenceYears =
        draft.stagger.length > 0
          ? Math.min(...draft.stagger.map((s) => s.every))
          : (draft.termYears ?? 2);
      const chamberTurnedOver =
        lastHandover !== null &&
        holding !== undefined &&
        holding.kind === 'openstates' &&
        hasChamberTurnedOver(
          `${state}|${holding.chamber}`,
          lastHandover.handoverDate,
          cadenceYears,
        );
      const latestDistrictStart =
        holding !== undefined && holding.kind === 'openstates'
          ? districtLatestStart.get(`${state}|${holding.chamber}|${holding.district.trim()}`)
          : undefined;
      const districtHasNewerMember =
        lastHandover !== null &&
        latestDistrictStart !== undefined &&
        latestDistrictStart >= lastHandover.handoverDate;
      const districtSeatKey = `${draft.typeId}|${draft.districtKey}`;
      const districtTotalSeats = seatsByDistrict.get(districtSeatKey) ?? draft.seats;
      const mappedDistrictCount = (mappedTo.get(draft.districtKey) ?? []).filter((personKey) =>
        personSlugs.has(personKey),
      ).length;
      const districtTotalHolders = Math.max(
        holdersByDistrict.get(districtSeatKey)?.size ?? effectiveHolders.length,
        mappedDistrictCount,
      );
      // In multi-seat and positioned multi-member districts, a newer member only blocks clearing
      // the turnover hold when total modeled members across the district exceed its total seats.
      const districtOverCapacity = districtTotalHolders > districtTotalSeats;
      // Determine the start of the earliest term still running on `lastHandover.handoverDate`
      // (for staggered multi-seat districts like WV Senate where one seat is in mid-term).
      let runningTermStart = lastHandover?.handoverDate ?? null;
      if (
        lastHandover !== null &&
        termStart !== null &&
        draft.termYears !== null &&
        cadenceYears > 0 &&
        cadenceYears < draft.termYears
      ) {
        const oldestRunningYear = lastHandover.electionYear - draft.termYears + cadenceYears;
        const matchContest = regularContestsByYearAsc(contests).find(
          (c) => c.electionYear === oldestRunningYear,
        );
        try {
          const computed = termEndFor(termStart.node.value, oldestRunningYear, {
            electionDate: matchContest?.electionDate ?? null,
          });
          if (runningTermStart === null || computed < runningTermStart) {
            runningTermStart = computed;
          }
        } catch {
          // Keep lastHandover.handoverDate when the rule needs an out-of-window election date.
        }
      }
      const startedWithinRunningTerm =
        runningTermStart !== null &&
        holding !== undefined &&
        holding.kind === 'openstates' &&
        legislatorHasRoleStartOnOrAfter(
          input.legislature?.rows.get(holding.id),
          state,
          holding.chamber,
          holding.district,
          runningTermStart,
          input.today,
        );
      // Clear the statutory turnover hold once the archive shows sufficient chamber turnover and
      // the district is not over capacity with a newer member; never mark a member whose own start
      // date already lies within a running term.
      const clearedByChamberTurnover =
        chamberTurnedOver && !(districtHasNewerMember && districtOverCapacity);
      const statutoryTurnoverHold =
        holderUntil === null &&
        holding !== undefined &&
        holding.kind === 'openstates' &&
        archiveEndedOn === null &&
        lastHandover !== null &&
        termStart !== null &&
        daysSinceHandover !== null &&
        daysSinceHandover >= 0 &&
        !startedWithinRunningTerm &&
        !clearedByChamberTurnover &&
        !legislatorHasNewTermProof(
          input.legislature?.rows.get(holding.id),
          state,
          holding.chamber,
          holding.district,
          lastHandover.handoverDate,
        )
          ? { handover: lastHandover, termStart }
          : null;
      // Never renew an ended legislator to the next cycle on or after their seat's term-start day
      // until the archive or a certified result confirms them in the new term. A statutory
      // turnover hold is not a confirmed term end: leave `term_end` and `until` unset so roll-call
      // linking keeps the sitting member active while `term_ended_on` records the hold metadata.
      let holderRule: HolderDateRule | null = rule;
      if (archiveEndedOn !== null) {
        holderRule =
          lastHandover !== null &&
          termStart !== null &&
          lastHandover.handoverDate === archiveEndedOn
            ? {
                ...termStart,
                electionYear: lastHandover.electionYear,
                electionDate: lastHandover.electionDate,
              }
            : null;
      } else if (statutoryTurnoverHold !== null) {
        holderRule = null;
      } else if (isPartialStaggeredDistrict && termStart !== null) {
        holderRule = partialStaggeredHolderRule({
          termStart,
          termYears: draft.termYears,
          stagger: draft.stagger,
          contests,
          startDate: dateSource?.currentStart ?? dateSource?.since ?? null,
          today: input.today,
        });
      }
      const dates = holderDates(
        sourceKey,
        dateSource,
        holderRule,
        input.now,
        extraSinceEvidence === undefined ? undefined : { since: extraSinceEvidence, termEnd: [] },
      );
      const termEndValue = dates.term_end;
      const termEndedOn = archiveEndedOn ?? statutoryTurnoverHold?.handover.handoverDate ?? null;
      let termEndedMeta: FieldMetaRow | null = null;
      if (archiveEndedOn !== null && holding !== undefined && holding.kind === 'openstates') {
        termEndedMeta = {
          source_url: `${OPENSTATES_PEOPLE_TREE}/${state.toLowerCase()}/legislature`,
          quote: `${holding.id}, end_date ${archiveEndedOn}`,
          confidence: 'medium',
          checked_at: input.legislature?.checkedAt ?? input.now.toISOString(),
        };
      } else if (statutoryTurnoverHold !== null) {
        counts.legislator_held_past_term_end += 1;
        termEndedMeta = {
          source_url: statutoryTurnoverHold.termStart.node.source_url,
          quote: statutoryTurnoverHold.termStart.node.quote,
          confidence: statutoryTurnoverHold.termStart.mark?.grounded === true ? 'medium' : 'low',
          checked_at: statutoryTurnoverHold.termStart.mark?.checked_at ?? input.now.toISOString(),
          rule_citation: statutoryTurnoverHold.termStart.node.citation,
        };
      }
      if (dates.since !== null) counts.holders_since_known += 1;
      if (termEndValue !== null) counts.holders_term_end_known += 1;
      if (dates.agree) counts.holders_term_end_agree += 1;
      if (dates.conflict !== null) {
        counts.holders_term_end_conflict += 1;
        conflicts.push(dates.conflict);
      }
      const fieldMeta: FieldMetaMap = {
        ...dates.field_meta,
        ...(termEndValue !== null &&
        dates.field_meta['term_end'] === undefined &&
        termEndedMeta !== null
          ? { term_end: termEndedMeta }
          : {}),
        ...(rosterProof ? { person: rosterProof } : {}),
        ...(termEndedMeta !== null ? { term_ended_on: termEndedMeta } : {}),
        ...(coTermLimitedMeta !== null ? { term_limited: coTermLimitedMeta } : {}),
      };
      officeholders.push(
        BOfficeholderSchema.parse({
          source_key: sourceKey,
          office_key: slug,
          person_key: personKey,
          seat_label: null,
          since: dates.since,
          until: holderUntil,
          term_end: termEndValue,
          ...(termEndedOn !== null && termEndedMeta !== null ? { term_ended_on: termEndedOn } : {}),
          seat_up_next:
            next === null
              ? null
              : isPartialStaggeredDistrict
                ? holderRule === null
                  ? null
                  : holderRule.electionYear === Number(next.date.slice(0, 4))
                : true,
          term_limited: coTermLimited,
          not_running: null,
          cash_on_hand_cents: null,
          cash_as_of: null,
          cash_source_url: null,
          field_meta: fieldMeta,
        } satisfies BOfficeholder),
      );
    }
  }

  const elections = federalElections(state, federalPending, input.now);
  counts.federal_elections = elections.length;

  const personRows: BPerson[] = [];
  const sourceRows: PersonSourceRow[] = [];
  for (const person of people.values()) {
    const slug = personSlugs.get(person.source_key);
    if (slug === undefined) {
      continue;
    }
    personRows.push(BPersonSchema.parse({ ...person, slug } satisfies BPerson));
    const source = personSources.get(person.source_key);
    if (source !== undefined) {
      sourceRows.push(PersonSourceRowSchema.parse(source));
    }
  }

  return {
    offices: sortBy(offices, (o) => o.source_key),
    officePowers: sortBy(officePowers, (p) => p.source_key),
    people: sortBy(personRows, (p) => p.source_key),
    officeholders: sortBy(officeholders, (h) => h.source_key),
    officeRefs: sortBy(officeRefs, (r) => r.slug),
    personSources: sortBy(sourceRows, (s) => s.person_key),
    elections: sortBy(elections, (e) => e.source_key),
    counts,
    districts: sortBy(floterialDistricts, (d) => d.source_key),
    unions: sortBy(unions, (u) => u.key),
    floterialError,
    conflicts: sortBy(conflicts, (row) => row.row_key),
    vacancies: sortBy(seatVacancies, (row) => `${row.office_key}|${row.source}`),
  };
}

/**
 * The geometry row of each floterial district: the dissolve of its components' stage 1 rows
 * (PIPE-geometry step 10). A component with no row in `stage1Geometry` throws
 * GeometryInputMissing naming its key.
 */
export async function floterialGeometry(
  unions: KnownOutput['unions'],
  stage1Geometry: ReadonlyMap<string, BGeometry>,
  stateFips: string,
): Promise<readonly BGeometry[]> {
  const rows: BGeometry[] = [];
  for (const { key, componentKeys } of unions) {
    const components = componentKeys.map((componentKey) => {
      const row = stage1Geometry.get(componentKey);
      if (row === undefined) {
        throw new GeometryInputMissing(componentKey);
      }
      return row;
    });
    rows.push(BGeometrySchema.parse(await unionRow(key, components, stateFips)));
  }
  return sortBy(rows, (row) => row.source_key);
}

/** The districts with each one's `geom_hash` taken from its geometry row, which must exist. */
export function withGeometryHashes(
  districts: readonly BDistrict[],
  geometry: readonly BGeometry[],
): readonly BDistrict[] {
  const byKey = new Map(geometry.map((row) => [row.source_key, row]));
  return districts.map((district) => {
    const row = byKey.get(district.source_key);
    if (row === undefined) {
      throw new GeometryInputMissing(district.source_key);
    }
    return { ...district, geom_hash: row.geom_hash };
  });
}

const BLOCKING = [
  'slug_unique',
  'openstates_header',
  'congress_header',
  'dataset_unavailable',
  'floterial_districts',
];

/** Stage 1's output of a state is missing or holds no state row or state district. */
export class KnownInputMissing extends Error {
  override readonly name = 'KnownInputMissing';
}

function failed(name: string, detail: string): StageResult {
  return { files: [], checks: [{ name, passed: false, detail }], datasets: {} };
}

function countsDetail(counts: Readonly<Record<string, number>>): string {
  return Object.entries(counts)
    .map(([name, value]) => `${name}=${String(value)}`)
    .join(' ');
}

type ParsedLegislators = Awaited<ReturnType<typeof parseLegislatorsCsv>>;

/**
 * Replaces the stage's conflicts list for the state (`reports/conflicts/<stage>/<ST>`, D-944): the
 * rows when there are some, an empty list over an earlier file when there are none, and nothing
 * when there are none and no earlier file, so a state that never disagreed leaves no report.
 */
export async function replaceConflicts(
  ctx: Pick<RunContext, 'bucket'>,
  stage: 's02-known' | 's09-people',
  state: string,
  rows: readonly ConflictRow[],
): Promise<void> {
  if (
    rows.length > 0 ||
    (await ctx.bucket.head(bucketKeys.conflictsReport(stage, state))) !== null
  ) {
    await writeConflicts(ctx, stage, state, rows);
  }
}

/** The check a holder file that could not be read fails; never blocking (O-D). */
const HOLDER_DATES_CHECK = 'holder_dates';

type HolderFiles = {
  readonly congress: Awaited<ReturnType<typeof loadCongressTerms>> | null;
  readonly legislature: Awaited<ReturnType<typeof loadLegislature>> | null;
  readonly clerkHouse: ClerkMemberRoster | null;
  readonly openStatesPulls: OpenStatesPullSummary | null;
  readonly checks: StageResult['checks'];
};

/**
 * `legislators-current.yaml`, the Open States legislator files, the House Clerk `MemberData.xml`
 * roster, and open `openstates/people` pull-request signals, each once per run. A file that
 * cannot be downloaded or read is null with a failed, non-blocking `holder_dates:<dataset>` check,
 * so its holders keep no dates and the state still loads.
 */
async function loadHolderFiles(ctx: RunContext): Promise<HolderFiles> {
  const checks: StageResult['checks'][number][] = [];
  const unavailable = (error: unknown, dataset: string): null => {
    if (error instanceof DatasetUnavailableError) {
      checks.push({
        name: `${HOLDER_DATES_CHECK}:${dataset}`,
        passed: false,
        detail: error.reason,
      });
      return null;
    }
    if (
      error instanceof DatasetFileMissingError ||
      error instanceof CongressTermsUnreadableError ||
      error instanceof CongressCommitteesFormatError
    ) {
      checks.push({ name: `${HOLDER_DATES_CHECK}:${dataset}`, passed: false, detail: error.name });
      return null;
    }
    throw error;
  };
  const congress = await loadCongressTerms(ctx).catch((error: unknown) =>
    unavailable(error, CONGRESS_TERMS_DATASET),
  );
  const legislature = await loadLegislature(ctx).catch((error: unknown) =>
    unavailable(error, OPENSTATES_PEOPLE_DATASET),
  );
  const clerkLoaded = await loadClerkMemberRoster(ctx).catch((error: unknown) =>
    unavailable(error, 'house-clerk-members'),
  );
  let clerkHouse: ClerkMemberRoster | null = null;
  if (clerkLoaded !== null) {
    if ('refused' in clerkLoaded) {
      checks.push({
        name: `${HOLDER_DATES_CHECK}:house-clerk-members`,
        passed: false,
        detail: `refused:${clerkLoaded.refused}`,
      });
    } else {
      clerkHouse = clerkLoaded;
    }
  }
  const openStatesPulls = await loadOpenStatesPullSignals(ctx).catch(() => null);
  if (legislature?.retainedAt)
    checks.push({
      name: HOLDER_DATES_CHECK + ':' + OPENSTATES_PEOPLE_DATASET,
      passed: false,
      detail: 'revision_unavailable: verified archive ' + legislature.retainedAt.slice(0, 10),
    });
  return { congress, legislature, clerkHouse, openStatesPulls, checks };
}

/**
 * Stage 2's known bodies with the rules modules `deps.rulesFor` gives and, when `deps.mapperFor` is
 * given, its Open States label mappers.
 */
export function makeS02Known(deps: {
  rulesFor: (s: string) => StateRules | null;
  mapperFor?: (state: string, stateFips: string) => DistrictMapper;
}): StageModule {
  let reference: Promise<{
    relevance: RelevanceDefaults;
    parties: PartiesFile;
    chamberPages: ChamberPageIndex;
  }> | null = null;
  const loadReference = () =>
    (reference ??= (async () => ({
      relevance: await loadRelevanceDefaults(repoRoot()),
      parties: await loadParties(),
      chamberPages: await loadChamberPages(),
    }))());
  const parsedLegislators = new WeakMap<RunContext, Promise<ParsedLegislators>>();
  const legislatorsOf = (ctx: RunContext): Promise<ParsedLegislators> => {
    let parsed = parsedLegislators.get(ctx);
    if (parsed === undefined) {
      parsed = loadLegislators(ctx).then(({ text }) => parseLegislatorsCsv(text));
      parsed.catch(() => parsedLegislators.delete(ctx));
      parsedLegislators.set(ctx, parsed);
    }
    return parsed;
  };

  /** Step 4b: the President and the Vice President on the nation (D-943). */
  const runNation = async (ctx: RunContext, opts: StageOptions): Promise<StageResult> => {
    const checkedAt = ctx.now.toISOString();
    const checks: StageResult['checks'][number][] = [];
    // The holders' file (dataset congress-executive): one that cannot be had leaves the offices
    // without holders, never the step failed.
    let executive: NationalInput['executive'] = null;
    try {
      const file = await loadExecutive(ctx);
      executive = {
        people: file.people,
        holders: currentHolders(file, ctx.today),
        invalid: file.invalid,
        checkedAt,
      };
    } catch (error) {
      if (error instanceof DatasetUnavailableError) {
        checks.push({
          name: `${HOLDER_DATES_CHECK}:${EXECUTIVE_DATASET}`,
          passed: false,
          detail: error.reason,
        });
      } else if (
        error instanceof DatasetFileMissingError ||
        error instanceof ExecutiveUnreadableError
      ) {
        checks.push({
          name: `${HOLDER_DATES_CHECK}:${EXECUTIVE_DATASET}`,
          passed: false,
          detail: error.name,
        });
      } else {
        throw error;
      }
    }
    // Counts only: never a person's name (D-084).
    ctx.log.info('known.executive', {
      read: executive !== null,
      people: executive?.people.length ?? 0,
      invalid: executive?.invalid ?? 0,
      president: executive?.holders.president != null,
      vicePresident: executive?.holders.vicePresident != null,
      failure: checks[0]?.detail ?? null,
    });
    const marks = await groundPresidency(ctx);
    const { relevance, parties } = await loadReference();
    const rulesByState: Record<string, StateRules> = {};
    for (const { code } of PIPELINE_STATES) {
      const rules = deps.rulesFor(code);
      if (rules !== null) rulesByState[code] = rules;
    }
    const failures: string[] = [];
    const assigner =
      (registry: SlugRegistry) =>
      (requests: readonly SlugRequest[]): ReadonlyMap<string, string> => {
        const result = assignSlugs(registry, requests);
        failures.push(...result.failures);
        return result.assigned;
      };
    const output = buildNational({
      today: ctx.today,
      now: ctx.now,
      executive,
      electoralVotes: await loadElectoralVotes(),
      marks,
      rulesByState,
      relevanceDefaults: relevance,
      parties,
      assignSlugs: assigner(await loadSlugRegistry(ctx.bucket, 'offices')),
      assignPersonSlugs: assigner(await loadSlugRegistry(ctx.bucket, 'people')),
    });
    const slugFailures = failures.length + output.slugFailures.length;
    if (slugFailures > 0) {
      return failed('slug_unique', `failures=${String(slugFailures)}`);
    }
    const files = [
      await opts.out.writeRows(S02_KNOWN_FILES.offices, output.offices),
      await opts.out.writeRows(S02_KNOWN_FILES.officePowers, output.officePowers),
      await opts.out.writeRows(S02_KNOWN_FILES.people, output.people),
      await opts.out.writeRows(S02_KNOWN_FILES.officeholders, output.officeholders),
      await opts.out.writeRows(S02_KNOWN_FILES.personSources, output.personSources),
      await opts.out.writeRows(S02_KNOWN_FILES.elections, output.elections),
      await opts.out.writeRows(S02_KNOWN_FILES.electorContests, output.electorContests),
    ];
    if (!opts.dryRun) {
      await replaceConflicts(ctx, 's02-known', NATION_STATE, output.conflicts);
    }
    ctx.log.info('known.counts', { state: NATION_STATE, ...output.counts });
    return {
      files,
      checks: [
        { name: 'slug_unique', passed: true, detail: 'failures=0' },
        { name: 'known', passed: true, detail: countsDetail(output.counts) },
        ...checks,
      ],
      datasets:
        executive === null
          ? {}
          : { [EXECUTIVE_DATASET]: datasetEntry(ctx, EXECUTIVE_DATASET, ctx.today) },
    };
  };

  return {
    id: 's02-known',
    milestone: 2,
    blockingChecks: BLOCKING,
    async states(ctx) {
      // The 51 first, then the nation (step 4b): the daily `known` job refreshes its holders too.
      const listed = await listStageStates(ctx, 's01-base');
      const states = listed.filter((state) => state !== NATION_STATE);
      return listed.includes(NATION_STATE) ? [...states, NATION_STATE] : states;
    },
    async run(ctx, state, opts): Promise<StageResult> {
      if (state === NATION_STATE) {
        return runNation(ctx, opts);
      }
      const districts = await loadStageRows(ctx, 's01-base', state, 'districts', BDistrictSchema);
      const jurisdictions = await loadStageRows(
        ctx,
        's01-base',
        state,
        'jurisdictions',
        BJurisdictionSchema,
      );
      const stateRow = jurisdictions?.find((row) => row.source_key === `state:${state}`);
      const stateDistrict = districts?.find((row) => row.source_key.startsWith('tiger:state:'));
      if (districts === null || stateRow === undefined || stateDistrict === undefined) {
        throw new KnownInputMissing(`stage 1 has no complete output for ${state}`);
      }
      const stateFips = stateDistrict.source_key.slice('tiger:state:'.length);
      const payInputs = await payStamps(ctx.bucket, state, true);
      const template = await readTemplateOutput(ctx, state);

      let openStatesFile: LoadedOpenStatesFile | null = null;
      let legislators: ParsedLegislators;
      try {
        try {
          openStatesFile = await loadOpenStates(ctx, state);
        } catch (error) {
          // Territories without an Open States CSV still load their U.S. House delegate from
          // `congress-legislators` without failing the run.
          if (!(isTerritoryCode(state) && error instanceof DatasetUnavailableError)) {
            throw error;
          }
        }
        legislators = await legislatorsOf(ctx);
      } catch (error) {
        if (error instanceof DatasetUnavailableError) {
          return failed(`dataset_unavailable:${error.dataset}`, error.reason);
        }
        throw error;
      }
      const openStates =
        openStatesFile === null
          ? ({ ok: true, rows: [], dropped: 0 } as const)
          : await parseOpenStatesCsv(openStatesFile.text);
      if (!openStates.ok) {
        return failed('openstates_header', `missing=${openStates.missing.join(',')}`);
      }
      if (!legislators.ok) {
        return failed('congress_header', `missing=${legislators.missing.join(',')}`);
      }

      // The holders' own files (O-D): a file that cannot be had leaves the dates null, never the
      // state failed.
      const holderFiles = await loadHolderFiles(ctx);
      // Position evidence is optional and cannot block another state's known bodies.
      const waRows = state === 'WA' && stateFips === '53' ? await readWaHouse(ctx) : null;
      const waHouse =
        waRows &&
        matchWaHouse(
          waRows,
          openStates.rows,
          holderFiles.legislature && !holderFiles.legislature.retainedAt
            ? { roles: holderFiles.legislature.people, today: ctx.today }
            : undefined,
        );
      const meLegislature = state === 'ME' ? await readMeLegislature(ctx) : null;
      const federalMarks = await groundFederalTerms(ctx);
      const { relevance, parties, chamberPages } = await loadReference();
      const termLimitsFile = await loadTermLimitsFile(state);
      const failures: string[] = [];
      const assigner =
        (registry: SlugRegistry) =>
        (requests: readonly SlugRequest[]): ReadonlyMap<string, string> => {
          const result = assignSlugs(registry, requests);
          failures.push(...result.failures);
          return result.assigned;
        };
      const checkedAt = ctx.now.toISOString();
      const output = buildKnownBodies({
        state,
        stateFips,
        stateName: stateRow.name,
        today: ctx.today,
        now: ctx.now,
        districts,
        template,
        rules: deps.rulesFor(state),
        openStates: openStates.rows,
        ...(waHouse ? { waHouse } : {}),
        ...(meLegislature !== null ? { meLegislature } : {}),
        legislators: legislators.rows.filter((member) => member.state === state),
        federalMarks,
        relevanceDefaults: relevance,
        parties,
        chamberPages,
        assignSlugs: assigner(await loadSlugRegistry(ctx.bucket, 'offices')),
        assignPersonSlugs: assigner(await loadSlugRegistry(ctx.bucket, 'people')),
        openStatesCheckedAt: checkedAt,
        legislatorsCheckedAt: checkedAt,
        ...(deps.mapperFor === undefined ? {} : { mapper: deps.mapperFor(state, stateFips) }),
        congressTerms:
          holderFiles.congress === null ? null : { rows: holderFiles.congress.members, checkedAt },
        legislature:
          holderFiles.legislature === null
            ? null
            : {
                rows: holderFiles.legislature.people,
                checkedAt: holderFiles.legislature.retainedAt ?? checkedAt,
              },
        clerkHouse:
          holderFiles.clerkHouse === null ? null : { rows: holderFiles.clerkHouse, checkedAt },
        openStatesPulls: holderFiles.openStatesPulls,
        openStatesVacancies:
          holderFiles.legislature === null
            ? null
            : {
                rows: holderFiles.legislature.vacancies,
                checkedAt: holderFiles.legislature.retainedAt ?? checkedAt,
              },
        termLimitsFile,
      });
      // A floterial label error fails the state, which keeps its last good output (rule 10).
      if (output.floterialError !== null) {
        return failed('floterial_districts', output.floterialError);
      }
      if (failures.length > 0) {
        return failed('slug_unique', `failures=${String(failures.length)}`);
      }
      let floterialRows: readonly BDistrict[] = [];
      let floterialShapes: readonly BGeometry[] = [];
      if (output.unions.length > 0) {
        const wanted = new Set(output.unions.flatMap((union) => union.componentKeys));
        const stage1 =
          (await loadStageRows(ctx, 's01-base', state, 'geometry', BGeometrySchema)) ?? [];
        floterialShapes = await floterialGeometry(
          output.unions,
          new Map(stage1.filter((row) => wanted.has(row.source_key)).map((r) => [r.source_key, r])),
          stateFips,
        );
        floterialRows = withGeometryHashes(output.districts, floterialShapes);
      }

      const files = [
        await opts.out.writeRows(S02_KNOWN_FILES.offices, output.offices),
        await opts.out.writeRows(S02_KNOWN_FILES.officePowers, output.officePowers),
        await opts.out.writeRows(S02_KNOWN_FILES.people, output.people),
        await opts.out.writeRows(S02_KNOWN_FILES.officeholders, output.officeholders),
        await opts.out.writeRows(S02_KNOWN_FILES.officeRefs, output.officeRefs),
        await opts.out.writeRows(S02_KNOWN_FILES.personSources, output.personSources),
        await opts.out.writeRows(S02_KNOWN_FILES.elections, output.elections),
        await opts.out.writeRows(S02_KNOWN_FILES.districts, floterialRows),
        await opts.out.writeRows(S02_KNOWN_FILES.geometry, floterialShapes),
        await opts.out.writeRows(S02_KNOWN_FILES.vacancies, output.vacancies),
      ];
      const payChecks = payReceipts(state, ctx.now, output.offices, payInputs, template);
      if (payChecks.length) files.push(await opts.out.writeRows(PAY_EVIDENCE_FILE, payChecks));
      // The term ends whose sources disagree replace the stage's last list (D-944).
      if (!opts.dryRun) {
        await replaceConflicts(ctx, 's02-known', state, output.conflicts);
      }
      const extraChecks: StageResult['checks'][number][] = [...holderFiles.checks];
      if (
        openStatesFile !== null &&
        openStatesFile.fromStoredFallback &&
        openStatesFile.ageDays > OPENSTATES_FALLBACK_MAX_AGE_DAYS
      ) {
        ctx.log.warn('openstates.fallback_stale_alarm', {
          state,
          edition: openStatesFile.edition,
          ageDays: openStatesFile.ageDays,
          maxAgeDays: OPENSTATES_FALLBACK_MAX_AGE_DAYS,
        });
        extraChecks.push({
          name: 'openstates_fallback_age',
          passed: false,
          detail: `edition=${openStatesFile.edition} age_days=${String(openStatesFile.ageDays)} max_days=${String(OPENSTATES_FALLBACK_MAX_AGE_DAYS)}`,
        });
      }
      if (holderFiles.legislature !== null && openStatesFile !== null) {
        const archiveCommitDate = (await loadExecutives(ctx).catch(() => null))?.commitDate ?? null;
        const staleness = evaluateOpenStatesStaleness({
          csvLastModified: openStatesFile.lastModified,
          archiveCommitDate,
          archiveOnlyCurrent: output.counts.legislator_archive_only_current,
          seatMismatches: output.counts.legislator_seat_corrected,
        });
        if (staleness.stale) {
          ctx.log.warn('openstates.csv_stale_alarm', {
            state,
            reasons: staleness.reasons,
            csvLastModified: staleness.csvLastModified,
            archiveCommitDate: staleness.archiveCommitDate,
            archiveOnlyCurrent: staleness.archiveOnlyCurrent,
            seatMismatches: staleness.seatMismatches,
          });
          extraChecks.push({
            name: 'openstates_csv_freshness',
            passed: false,
            detail: `reasons=${staleness.reasons.join(',')} archive_only=${String(staleness.archiveOnlyCurrent)} seat_mismatches=${String(staleness.seatMismatches)}`,
          });
        }
      }
      if (output.counts.openstates_vacancies_expired_review > 0) {
        const due = output.vacancies.filter((row) => row.status === 'review_due');
        ctx.log.warn('openstates.vacancy_review_due', {
          state,
          count: due.length,
          offices: due.map((row) => ({
            office_key: row.office_key,
            vacant_until: row.vacant_until,
          })),
        });
        extraChecks.push({
          name: 'openstates_vacancy_review',
          passed: false,
          detail: `review_due=${String(due.length)} offices=${due.map((row) => row.office_key).join(',')}`,
        });
      }
      if (holderFiles.openStatesPulls !== null && output.counts.openstates_open_pr_signals > 0) {
        const statePulls = holderFiles.openStatesPulls.byState.get(state);
        ctx.log.info('openstates.open_pr_signals', {
          state,
          signals: output.counts.openstates_open_pr_signals,
          corroborated: output.counts.openstates_open_pr_corroborated === 1,
          newestPull: statePulls?.newestPullNumber ?? holderFiles.openStatesPulls.newestPullNumber,
        });
        extraChecks.push({
          name: 'openstates_open_prs',
          passed: true,
          detail: `signals=${String(output.counts.openstates_open_pr_signals)} corroborated=${String(output.counts.openstates_open_pr_corroborated)} newest_pr=${String(statePulls?.newestPullNumber ?? holderFiles.openStatesPulls.newestPullNumber ?? 0)}`,
        });
      }
      ctx.log.info('known.counts', { state, ...output.counts });
      const datasets: Record<string, StageResult['datasets'][string]> = {
        ...(openStatesFile === null
          ? {}
          : { openstates: datasetEntry(ctx, 'openstates', openStatesFile.edition) }),
        'congress-legislators': datasetEntry(ctx, 'congress-legislators', ctx.today),
      };
      if (holderFiles.congress !== null) {
        datasets[CONGRESS_TERMS_DATASET] = datasetEntry(ctx, CONGRESS_TERMS_DATASET, ctx.today);
      }
      if (holderFiles.clerkHouse !== null) {
        datasets['house-clerk-members'] = datasetEntry(ctx, 'house-clerk-members', ctx.today);
      }
      if (meLegislature !== null) {
        datasets['me-legislature-members'] = datasetEntry(ctx, 'me-legislature-members', ctx.today);
      }
      if (holderFiles.legislature !== null) {
        datasets[OPENSTATES_PEOPLE_DATASET] = {
          ...datasetEntry(ctx, OPENSTATES_PEOPLE_DATASET, holderFiles.legislature.edition),
          edition: holderFiles.legislature.commit,
        };
      }
      return {
        files,
        checks: [
          rosterInput('s02-known', output.officeRefs, output.offices),
          { name: 'openstates_header', passed: true, detail: 'missing=' },
          { name: 'congress_header', passed: true, detail: 'missing=' },
          { name: 'slug_unique', passed: true, detail: 'failures=0' },
          {
            name: 'floterial_districts',
            passed: true,
            detail: `districts=${String(floterialRows.length)}`,
          },
          {
            name: 'known',
            passed: true,
            detail: countsDetail({
              ...output.counts,
              openstates_rows_dropped: openStates.dropped,
              ...(state === 'WA'
                ? {
                    wa_positions_read: waRows?.length ?? 0,
                    wa_positions_matched: waHouse?.size ?? 0,
                  }
                : {}),
              congress_rows_dropped: legislators.dropped,
              congress_terms_invalid: holderFiles.congress?.invalid ?? 0,
              legislature_files_invalid: holderFiles.legislature?.invalid ?? 0,
            }),
          },
          ...extraChecks,
        ],
        datasets,
      };
    },
  };
}

let defaultModule: StageModule | null = null;

function defaultS02(): StageModule {
  defaultModule ??= makeS02Known({ rulesFor });
  return defaultModule;
}

/** Stage 2's known bodies with the registered rules modules; built on first use. */
export const s02Known: StageModule = {
  id: 's02-known',
  milestone: 2,
  blockingChecks: BLOCKING,
  states: (ctx) => defaultS02().states(ctx),
  run: (ctx, state, opts) => defaultS02().run(ctx, state, opts),
};
