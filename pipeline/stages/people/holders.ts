// The pure core of stage 9's holders (PIPE-people-photos): stage 2's people re-emitted, the
// statewide holders of a template's statewide offices (D-315) from the Open States executive files
// and Wikidata, with the executives' `since` and `term_end` checked against the entry's cited term
// start (A10), the holders of stage 6's roster findings, every person's aliases, and the photo
// candidates.
import { rulesFor } from '@citizenrun/rules';
import type { StateRules } from '@citizenrun/rules';
import {
  BCommitteeMembershipSchema,
  BLegislativeCommitteeSchema,
  BOfficeholderSchema,
  BPersonAliasSchema,
  BPersonSchema,
  IsoDateSchema,
  looksPersonal,
  nameKey,
  parseName,
  personSlug,
  sourceKeyName,
} from '@citizenrun/shared';
import type {
  BCommitteeMembership,
  BJurisdiction,
  BLegislativeCommittee,
  BOffice,
  BOfficeholder,
  BPerson,
  BPersonAlias,
  BResult,
  FieldMetaMap,
  FieldMetaRow,
} from '@citizenrun/shared';
import { z } from 'zod';
import type { HolderRow } from '../../extract/stage6-files.ts';
import type { ConflictRow } from '../../lib/conflicts.ts';
import type { GovernorTermEntry, PartiesFile, PhotoTermsEntry } from '../../lib/data-files.ts';
import { PARTY_LABEL_RANK, normaliseParty } from '../../lib/party.ts';
import {
  CONGRESS_TERMS_DATASET,
  LEGISLATORS_HISTORICAL_URL,
  LEGISLATORS_YAML_URL,
  pastTerms,
} from '../../sources/congress-terms.ts';
import type {
  CongressMember,
  CongressTerm,
  PastCongressMember,
} from '../../sources/congress-terms.ts';
import { officialWebsite } from '../../sources/openstates.ts';
import type { CommitteeEntry } from '../../sources/openstates-committees.ts';
import { mapperFor } from '../../sources/openstates-districts/index.ts';
import {
  EXECUTIVE_HOLD_DAYS,
  executiveOfficeType,
  isCurrentRole,
  isWithinRoleHold,
  mergeGovernorRoleSpans,
  pastGovernorRoles,
  pastLegislativeRoles,
} from '../../sources/openstates-executive.ts';
import type {
  ExecutiveOfficeType,
  ExecutivePerson,
  PastGovernor,
  PastLegislator,
} from '../../sources/openstates-executive.ts';
import type { MunicipalityPerson } from '../../sources/openstates-municipalities.ts';
import {
  wikidataItemUrl,
  wikidataPerson as wikidataLabeledPerson,
} from '../../sources/wikidata.ts';
import type {
  WikidataHolder,
  WikidataPersonLabel,
  WikidataPersonMedia,
} from '../../sources/wikidata.ts';
import {
  isMichiganStatewideBoardKey,
  type MichiganStatewideBoardMember,
} from '../../sources/state-local-rosters/mi-manual.ts';
import { holderName } from '../../sources/state-local-rosters/types.ts';
import type { IncomingStatewideOfficer } from '../../sources/statewide-elected-list.ts';
import { wikipediaTitle } from '../../sources/wikimedia.ts';
import type { TemplateOutput } from '../../templates/output.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
import { evaluateTermStart, termEndFor, termStartDate } from '../../templates/term-start.ts';
import { holderDates, successorYearOf } from '../s02-known.ts';
import type { HolderDateRule, HolderDateSource, HolderDates } from '../s02-known.ts';
import { contestsInWindow } from '../shared/contests.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { PersonSourceRow } from '../shared/person-source.ts';
import { termsForMayor } from './nyc-mayor.ts';
import type { MayorTerm } from './nyc-mayor.ts';
import { executivePartyEvidence, municipalPartyEvidence } from './party.ts';
import type { PartyEvidence } from './party.ts';
import type { PhotoCandidate } from './photos.ts';
import { rosterHolders } from './roster.ts';
import {
  buildIncomingStatewideRecords,
  evaluateIncomingHandover,
  samePersonByFamilyAndInitial,
  statewideSeatKey,
} from './statewide-incoming.ts';
import type { IncomingOfficeholderRecord } from './statewide-incoming.ts';

export type PeopleInput = {
  readonly state: string;
  readonly today: string;
  readonly now: Date;
  readonly knownPeople: readonly BPerson[]; // stage-out/s02-known/<ST>/
  readonly knownSources: readonly PersonSourceRow[];
  readonly coopPeople: readonly BPerson[]; // stage-out/s02-coops/<ST>/
  readonly template: TemplateOutput | null; // stage-out/s03-templates/<ST>/
  readonly officeRefs: readonly OfficeRefRow[]; // stage-out/s02-known, s02-coops and s04-expand/<ST>/
  readonly executives: readonly ExecutivePerson[]; // already filtered to the state's folder
  readonly wikidata: ReadonlyMap<string, readonly WikidataHolder[]>; // by template entry key
  readonly parties: PartiesFile; // data/parties.yaml, for normaliseParty
  readonly holderRows: readonly HolderRow[]; // stage-out/s06-extract/<ST>/holders
  readonly photoTerms: readonly PhotoTermsEntry[]; // data/photo_terms.yaml
  /** The state's rules module, for the successor's election; absent: rulesFor(state). */
  readonly rules?: StateRules | null;
  /** Open States municipal holders (`data/<st>/municipalities/*.yml`) for the state. */
  readonly municipalities?: readonly MunicipalityPerson[];
  readonly nycMayorTerm?: MayorTerm | null;
  /** Stage 4 offices supply the placeholder flag absent from the office refs. */
  readonly municipalOffices?: readonly Pick<
    BOffice,
    'slug' | 'office_type_id' | 'jurisdiction_key' | 'placeholder'
  >[];
  /** Stage 1 jurisdictions for matching municipal holders to city mayor offices. */
  readonly jurisdictions?: readonly BJurisdiction[];
  /** Open States legislative committees (`data/<st>/committees/*.yml`) for the state. */
  readonly committees?: readonly CommitteeEntry[];
  /** The past members of Congress and past state legislators since 2017 (D-1024); absent: none. */
  readonly history?: HolderHistory;
  /** Open States person id -> Wikidata QID for statewide executives. */
  readonly statewideWikidata?: ReadonlyMap<string, string>;
  /** Wikidata QID -> English Wikipedia title and Commons P18 files for statewide executives. */
  readonly executiveMedia?: ReadonlyMap<string, WikidataPersonMedia>;
  /** Verified governor term entries for the state (`data/governor-terms.yaml`). */
  readonly governorTerms?: readonly GovernorTermEntry[];
  /** Wikidata QID -> English label and Wikipedia article for past governors not in Open States or Congress. */
  readonly governorLabels?: ReadonlyMap<string, WikidataPersonLabel>;
  /** Verified Michigan Manual / university board members for MI's 4 statewide education boards. */
  readonly michiganBoards?: readonly MichiganStatewideBoardMember[];
  /** Incoming statewide elected officers from `statewide-elected-list.ts` (second source). */
  readonly incomingStatewide?: readonly IncomingStatewideOfficer[];
  /** Certified election results (`s07-results`) so certified winners outrank second-source lists. */
  readonly certifiedResults?: readonly BResult[];
};

/** The sources of the past holders of Congress, the legislature, and state governors. */
export type HolderHistory = {
  /** The state's two-digit FIPS code, for the GEOIDs of past districts. */
  readonly stateFips: string;
  /** `legislators-current.yaml`: a current member's runs before the current one are past. */
  readonly currentMembers: readonly CongressMember[];
  /** `legislators-historical.yaml`, as `parsePastCongress` keeps it. */
  readonly pastMembers: readonly PastCongressMember[];
  readonly congressCheckedAt: string;
  /** Open States people with a past legislative role (`loadPastLegislators`). */
  readonly legislators: readonly PastLegislator[];
  /** Open States people with a past governor role (`loadPastGovernors`). */
  readonly pastGovernors?: readonly PastGovernor[];
  readonly openStatesCheckedAt: string;
  readonly openStatesCommit?: string;
  /** P8-23, as stage 7 computes it: `${year}|${layer}|${pastGeoid}` -> current district key. */
  readonly overlap: ReadonlyMap<string, string>;
  /** The election years whose past layers the overlap was computed for. */
  readonly overlapYears: readonly number[];
  /** Independent S02 service on these offices. It takes precedence over history. */
  readonly active?: readonly BOfficeholder[];
};

export type CommitteeUnknownMemberAlarm = {
  readonly state: string;
  readonly total: number;
  readonly skipped: number;
  readonly skippedPercent: number;
  readonly thresholdPercent: number;
  readonly missingPersonKeys: readonly string[];
};

/** Maximum share of a state's committee members that may be unknown before an alarm is raised. */
export const COMMITTEE_UNKNOWN_MEMBER_ALARM_PERCENT = 2;

export type HoldersOutput = {
  readonly people: readonly BPerson[];
  readonly aliases: readonly BPersonAlias[];
  readonly officeholders: readonly BOfficeholder[];
  readonly committees: readonly BLegislativeCommittee[];
  readonly committeeMemberships: readonly BCommitteeMembership[];
  readonly committeeUnknownMemberAlarm?: CommitteeUnknownMemberAlarm | null;
  readonly candidates: readonly PhotoCandidate[];
  readonly counts: Record<string, number>;
  /** The statewide term ends whose two sources disagree (`reports/conflicts/s09-people/<ST>`). */
  readonly conflicts: readonly ConflictRow[];
  /** The party evidence of the people this step reads a party for (executives and mayors), by person key (D-944). */
  readonly partyEvidence: ReadonlyMap<string, readonly PartyEvidence[]>;
};

/** A gap longer than this between one role's end and the next role's start breaks a run (A10). */
const ROLE_GAP_DAYS = 31;
const MS_PER_DAY = 86_400_000;

const OPENSTATES_PEOPLE_TREE = 'https://github.com/openstates/people/tree/main/data';

function dayNumber(date: string): number {
  return Date.parse(`${date}T00:00:00.000Z`) / MS_PER_DAY;
}

/** Maximum days between an archive role end date and a cited statutory term start to treat them as the same handover. */
const CITED_HANDOVER_TOLERANCE_DAYS = 35;

/**
 * South Dakota SDCL 3-1-2 allows officers to qualify on the first Monday in January or within
 * twenty days thereafter (and the Saturday before the second Tuesday), so a single fixed day
 * cannot override the archive's date.
 */
function isStatutoryTermEndOverrideEligible(entry: OfficeEntry): boolean {
  if (entry.term_start === null) return false;
  if (entry.term_start.citation === 'SDCL 3-1-2') return false;
  return true;
}

type CitedHandover = {
  readonly date: string;
  readonly meta: FieldMetaRow;
};

/**
 * Resolves the cited handover date from `entry.term_start` when it corresponds to an archive
 * role's `endDate`. Prefers the cited statutory day over the archive's date when they differ.
 */
function citedHandoverForEnd(
  input: PeopleInput,
  entry: OfficeEntry,
  archiveEndDate: string | null,
): CitedHandover | null {
  if (
    archiveEndDate === null ||
    entry.term_start === null ||
    input.template === null ||
    !isStatutoryTermEndOverrideEligible(entry)
  ) {
    return null;
  }
  const index = input.template.template.statewide.indexOf(entry);
  const mark =
    index >= 0 ? input.template.grounded[`statewide.${String(index)}.term_start`] : undefined;
  const endYear = Number(archiveEndDate.slice(0, 4));
  const singleStagger = entry.stagger.length === 1 ? entry.stagger[0] : undefined;
  let bestDate: string | null = null;
  let bestDelta = Infinity;
  for (const electionYear of [endYear - 1, endYear]) {
    if (
      singleStagger !== undefined &&
      singleStagger.every > 1 &&
      (((electionYear - singleStagger.first) % singleStagger.every) + singleStagger.every) %
        singleStagger.every !==
        0
    ) {
      continue;
    }
    let evaluated: ReturnType<typeof evaluateTermStart>;
    try {
      evaluated = evaluateTermStart(entry.term_start.value, electionYear);
    } catch (error) {
      if (error instanceof RangeError) continue;
      throw error;
    }
    if (evaluated.kind !== 'exact') continue;
    const candidate = evaluated.date;
    const delta = Math.abs(dayNumber(candidate) - dayNumber(archiveEndDate));
    if (delta <= CITED_HANDOVER_TOLERANCE_DAYS && delta < bestDelta) {
      bestDate = candidate;
      bestDelta = delta;
    }
  }
  if (bestDate === null) {
    return null;
  }
  return {
    date: bestDate,
    meta: {
      source_url: entry.term_start.source_url,
      quote: entry.term_start.quote,
      confidence: mark?.grounded === true ? 'medium' : 'low',
      checked_at: mark?.checked_at ?? input.now.toISOString(),
      rule_citation: entry.term_start.citation,
    },
  };
}

/**
 * Computes the unbroken run ending at `at` in `ordered` roles for `role`, returning `since` and
 * `termEnd` (or the cited handover date when `effectiveEnd` overrides the archive's end date).
 */
function executiveRunAt(
  ordered: readonly ExecutivePerson['roles'][number][],
  at: number,
  role: ExecutiveOfficeType,
  effectiveEnd?: string | null,
): { since: string | null; termEnd: string | null } | null {
  const current = ordered[at];
  if (current === undefined) {
    return null;
  }
  const holds = (r: ExecutivePerson['roles'][number]): boolean =>
    executiveOfficeType(r.type) === role;
  let first = current;
  for (let i = at - 1; i >= 0; i -= 1) {
    const previous = ordered[i];
    if (
      previous === undefined ||
      !holds(previous) ||
      previous.endDate === null ||
      first.startDate === null ||
      dayNumber(first.startDate) - dayNumber(previous.endDate) > ROLE_GAP_DAYS
    ) {
      break;
    }
    first = previous;
  }
  return { since: first.startDate, termEnd: effectiveEnd ?? current.endDate };
}

/**
 * The person's current holding of an executive role: `since` the earliest `start_date` of the
 * unbroken run of that role ending with the current one, and `termEnd` the current role's
 * `end_date`. Another role, or a gap of more than 31 days, breaks the run. Null when no role
 * of that kind is current on `today`.
 */
export function executiveTerms(
  person: ExecutivePerson,
  role: ExecutiveOfficeType,
  today: string,
): { since: string | null; termEnd: string | null } | null {
  const ordered = [...person.roles].sort((a, b) => {
    const left = a.startDate ?? '';
    const right = b.startDate ?? '';
    return left < right ? -1 : left > right ? 1 : 0;
  });
  const holds = (r: ExecutivePerson['roles'][number]): boolean =>
    executiveOfficeType(r.type) === role;
  let at = -1;
  ordered.forEach((r, i) => {
    if (holds(r) && isCurrentRole(r, today)) {
      at = i;
    }
  });
  return at < 0 ? null : executiveRunAt(ordered, at, role);
}

/** An executive's dates with the executive files' proof, or null when no role of the kind matches. */
function executiveSource(
  person: ExecutivePerson,
  role: ExecutiveOfficeType,
  input: PeopleInput,
  overrideTerms?: { since: string | null; termEnd: string | null } | null,
): HolderDateSource | null {
  const terms =
    overrideTerms !== undefined ? overrideTerms : executiveTerms(person, role, input.today);
  if (terms === null) {
    return null;
  }
  return {
    since: terms.since,
    termEnd: terms.termEnd,
    sourceUrl: `${OPENSTATES_PEOPLE_TREE}/${input.state.toLowerCase()}/executive`,
    sinceQuote: `${person.id}, start_date ${terms.since ?? ''}`,
    termEndQuote: `${person.id}, end_date ${terms.termEnd ?? ''}`,
    checkedAt: input.now.toISOString(),
  };
}

/** The statewide entry's cited term start and the year of its successor's election, or null. */
function statewideRule(
  input: PeopleInput,
  entry: OfficeEntry,
  ref: OfficeRefRow,
): HolderDateRule | null {
  const template = input.template;
  const node = entry.term_start;
  if (template === null || node === null) {
    return null;
  }
  const index = template.template.statewide.indexOf(entry);
  const rules = input.rules === undefined ? rulesFor(input.state) : input.rules;
  const contests =
    rules !== null && ref.schedule !== null && ref.track_set !== null
      ? contestsInWindow(ref, input.state, rules, input.today)
      : [];
  const electionYear = successorYearOf(contests, node.value, input.today);
  if (index < 0 || electionYear === null) {
    return null;
  }
  return { node, mark: template.grounded[`statewide.${String(index)}.term_start`], electionYear };
}

/**
 * When a statewide executive's archive end date disagrees with a grounded exact statutory term
 * start, prefers the statutory day with the law's source URL, quote, and citation while keeping
 * the archive's date recorded in the conflict list and conflicts report.
 */
function preferStatutoryExecutiveTermEnd(input: {
  readonly rowKey: string;
  readonly dates: HolderDates;
  readonly source: HolderDateSource;
  readonly entry: OfficeEntry;
  readonly rule: HolderDateRule | null;
  readonly termEnded: { readonly date: string; readonly meta: FieldMetaRow } | null;
}): HolderDates {
  if (!isStatutoryTermEndOverrideEligible(input.entry)) {
    return input.dates;
  }
  // Held executive past handover: use the cited statutory handover date with its own law proof
  // instead of attributing the statutory day to the Open States archive file.
  if (
    input.termEnded !== null &&
    input.entry.term_start !== null &&
    input.termEnded.meta.source_url === input.entry.term_start.source_url
  ) {
    const statutory = input.termEnded.date;
    const archiveEnd = input.source.termEnd;
    if (archiveEnd === null || archiveEnd === statutory) {
      return input.dates;
    }
    const archiveConflict = {
      value: archiveEnd,
      source_url: input.source.sourceUrl,
      quote: input.source.termEndQuote,
      checked_at: input.source.checkedAt,
    };
    return {
      ...input.dates,
      term_end: statutory,
      field_meta: {
        ...input.dates.field_meta,
        term_end: {
          ...input.termEnded.meta,
          conflict: [archiveConflict],
        },
      },
      conflict: {
        table: 'officeholders',
        row_key: input.rowKey,
        field: 'term_end',
        chosen: {
          value: statutory,
          source_url: input.termEnded.meta.source_url,
          checked_at: input.termEnded.meta.checked_at,
        },
        others: [archiveConflict],
      },
      agree: false,
    };
  }
  const { rule } = input;
  if (
    rule === null ||
    rule.mark?.grounded !== true ||
    rule.mark.checked_at === null ||
    input.source.termEnd === null
  ) {
    return input.dates;
  }
  let evaluated: ReturnType<typeof evaluateTermStart>;
  try {
    evaluated = evaluateTermStart(rule.node.value, rule.electionYear);
  } catch (error) {
    if (error instanceof RangeError) return input.dates;
    throw error;
  }
  if (evaluated.kind !== 'exact' || evaluated.date === input.source.termEnd) {
    return input.dates;
  }
  const statutory = evaluated.date;
  const archiveConflict = {
    value: input.source.termEnd,
    source_url: input.source.sourceUrl,
    quote: input.source.termEndQuote,
    checked_at: input.source.checkedAt,
  };
  return {
    ...input.dates,
    term_end: statutory,
    field_meta: {
      ...input.dates.field_meta,
      term_end: {
        source_url: rule.node.source_url,
        quote: rule.node.quote,
        confidence: 'medium',
        checked_at: rule.mark.checked_at,
        rule_citation: rule.node.citation,
        conflict: [archiveConflict],
      },
    },
    conflict: {
      table: 'officeholders',
      row_key: input.rowKey,
      field: 'term_end',
      chosen: {
        value: statutory,
        source_url: rule.node.source_url,
        checked_at: rule.mark.checked_at,
      },
      others: [archiveConflict],
    },
    agree: false,
  };
}

/** Cited correction for a statewide executive seat whose archive record lags a mid-term handover. */
export type StatewideHolderCorrection = {
  readonly state: string;
  readonly templateKey: string;
  readonly personKey: string;
  readonly name: string;
  readonly first: string;
  readonly last: string;
  readonly party: string;
  readonly partyLabel: string;
  readonly since: string;
  readonly termEnd: string;
  readonly sourceUrl: string;
  readonly sinceQuote: string;
  readonly termEndQuote: string;
  readonly partyQuote: string;
  readonly dataset: string;
};

/**
 * Cited statewide executive corrections applied before the archive while `today` falls within
 * `[since, termEnd)`. Always bounded by `termEnd` so the incoming elected successor is never hidden.
 */
export const STATEWIDE_HOLDER_CORRECTIONS: readonly StatewideHolderCorrection[] = Object.freeze([
  {
    state: 'OH',
    templateKey: 'attorney-general',
    personKey: 'state:OH:attorney-general:andy-wilson',
    name: 'Andy Wilson',
    first: 'Andy',
    last: 'Wilson',
    party: 'republican',
    partyLabel: 'Republican',
    since: '2026-06-07',
    termEnd: '2027-01-11',
    sourceUrl: 'https://www.ohioattorneygeneral.gov/About-AG',
    sinceQuote: 'Ohio Attorney General Andy Wilson, assumed office 2026-06-07',
    termEndQuote: 'Ohio Const. art. III, sec. 2, unexpired term ends 2027-01-11',
    partyQuote: 'OH attorney-general, party Republican',
    dataset: 'oh-attorney-general',
  },
]);

function statewideCorrectionFor(
  state: string,
  templateKey: string,
  today: string,
): StatewideHolderCorrection | null {
  for (const correction of STATEWIDE_HOLDER_CORRECTIONS) {
    if (
      correction.state === state &&
      correction.templateKey === templateKey &&
      today >= correction.since &&
      today < correction.termEnd
    ) {
      return correction;
    }
  }
  return null;
}

const LIEUTENANT_GOVERNOR = /lieutenant governor/i;
const AUDITOR_TITLE = /\b(auditor|comptroller)\b/i;
const AGRICULTURE_TITLE = /\bagriculture\b/i;
const SUPERINTENDENT_TITLE = /\bsuperintendent\b/i;

/** The executive role a statewide entry is held by, or null for an entry Open States does not list. */
export function executiveRoleOf(
  entry: Pick<OfficeEntry, 'office_type' | 'title'>,
): ExecutiveOfficeType | null {
  switch (entry.office_type) {
    case 'governor':
    case 'secretary-of-state':
    case 'attorney-general':
    case 'mayor':
    case 'state-treasurer':
    case 'insurance-commissioner':
    case 'labor-commissioner':
    case 'utility-commission':
    case 'oil-gas-land-commission':
      return entry.office_type;
    case 'state-education-board':
      return SUPERINTENDENT_TITLE.test(entry.title) ? 'superintendent' : null;
    case 'statewide-executive-other':
      if (LIEUTENANT_GOVERNOR.test(entry.title)) return 'lieutenant_governor';
      if (AUDITOR_TITLE.test(entry.title)) return 'auditor';
      if (AGRICULTURE_TITLE.test(entry.title)) return 'agriculture-commissioner';
      return null;
    default:
      return null;
  }
}

/** A statewide entry and the stage 4 office it made. */
export type StatewideOffice = { readonly entry: OfficeEntry; readonly ref: OfficeRefRow };

/** The template's statewide entries that stage 4's `office_refs` holds an office for. */
export function statewideOffices(
  state: string,
  template: TemplateOutput | null,
  officeRefs: readonly OfficeRefRow[],
): readonly StatewideOffice[] {
  if (template === null) {
    return [];
  }
  const out: StatewideOffice[] = [];
  for (const entry of template.template.statewide) {
    const ref = officeRefs.find(
      (row) =>
        row.origin === 's04-expand' &&
        row.jurisdiction_key === `state:${state}` &&
        row.template_key === entry.key,
    );
    if (ref !== undefined) {
      out.push({ entry, ref });
    }
  }
  return out;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

const nullIfBlank = (value: string | null | undefined): string | null =>
  value === null || value === undefined || value.trim() === '' ? null : value.trim();

function newPerson(opts: {
  key: string;
  name: string;
  first: string | null;
  middle: string | null;
  last: string | null;
  suffix: string | null;
  party: string | null;
  website?: string | null;
  dataset: string;
}): BPerson {
  return BPersonSchema.parse({
    source_key: opts.key,
    slug: personSlug(opts.name, opts.key),
    name: opts.name,
    first_name: opts.first,
    middle_name: opts.middle,
    last_name: opts.last,
    suffix: opts.suffix,
    party: opts.party,
    photo: null,
    website: opts.website ?? null,
    roster_only: false,
    origin: { created_by: 'bundle', key: opts.key, datasets: [opts.dataset] },
  });
}

function executivePerson(person: ExecutivePerson, parties: PartiesFile): BPerson {
  const key = `openstates:${person.id}`;
  const parsed = parseName(person.name, 'first_last');
  return newPerson({
    key,
    name: person.name,
    first: person.givenName ?? parsed.first,
    middle: person.givenName === null && person.familyName === null ? parsed.middle : null,
    last: person.familyName ?? parsed.last,
    suffix: person.familyName === null ? parsed.suffix : null,
    party: person.party === null ? null : normaliseParty(person.party, parties),
    website: officialWebsite(person.links),
    dataset: 'openstates-people',
  });
}

function municipalityPerson(person: MunicipalityPerson, parties: PartiesFile): BPerson {
  const key = `openstates:${person.id}`;
  const parsed = parseName(person.name, 'first_last');
  return newPerson({
    key,
    name: person.name,
    first: person.givenName ?? parsed.first,
    middle: person.givenName === null && person.familyName === null ? parsed.middle : null,
    last: person.familyName ?? parsed.last,
    suffix: person.familyName === null ? parsed.suffix : null,
    party: person.party === null ? null : normaliseParty(person.party, parties),
    website: officialWebsite(person.links),
    dataset: 'openstates-people',
  });
}

const PLACE_SUFFIX =
  /\b(city|town|village|borough|municipality|charter township|township|cdp|consolidated government|unified government)\b/g;

function normalizePlaceName(raw: string): string {
  return raw
    .toLowerCase()
    .replaceAll('_', ' ')
    .replaceAll('-', ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(PLACE_SUFFIX, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const municipalDate = z.iso.date();

/** A single real mayor office and a single corresponding city ref, never a last-row choice. */
function mayorRefs(input: PeopleInput): Map<string, OfficeRefRow | null> {
  const byCity = new Map<string, string | null>();
  for (const office of input.municipalOffices ?? []) {
    if (office.office_type_id !== 'mayor' || office.placeholder) continue;
    const key = office.jurisdiction_key;
    byCity.set(key, byCity.has(key) ? null : office.slug);
  }
  const refs = new Map<string, OfficeRefRow | null>();
  for (const ref of input.officeRefs) {
    if (
      ref.origin !== 's04-expand' ||
      ref.jurisdiction_kind !== 'city' ||
      ref.office_type_id !== 'mayor'
    )
      continue;
    const key = ref.jurisdiction_key;
    refs.set(key, !refs.has(key) && byCity.get(key) === ref.slug ? ref : null);
  }
  return refs;
}

function wikidataPerson(holder: WikidataHolder): BPerson {
  const parts = parseName(holder.label, 'first_last');
  return newPerson({
    key: `wikidata:${holder.personQid}`,
    name: holder.label,
    first: parts.first,
    middle: parts.middle,
    last: parts.last,
    suffix: parts.suffix,
    party: null,
    dataset: 'wikidata',
  });
}

function titlesOf(urls: readonly string[]): string[] {
  const titles: string[] = [];
  for (const url of urls) {
    const title = wikipediaTitle(url);
    if (title !== null && !titles.includes(title)) {
      titles.push(title);
    }
  }
  return titles;
}

function officeholder(
  ref: OfficeRefRow,
  personKey: string,
  dates: HolderDates | null = null,
  termEnded: { readonly date: string; readonly meta: FieldMetaRow } | null = null,
): BOfficeholder {
  const fieldMeta =
    termEnded === null
      ? (dates?.field_meta ?? {})
      : { ...(dates?.field_meta ?? {}), term_ended_on: termEnded.meta };
  return BOfficeholderSchema.parse({
    source_key: `${ref.slug}|${personKey}|`,
    office_key: ref.slug,
    person_key: personKey,
    seat_label: null,
    since: dates?.since ?? null,
    until: null,
    term_end: dates?.term_end ?? null,
    ...(termEnded === null ? {} : { term_ended_on: termEnded.date }),
    seat_up_next: null,
    term_limited: null,
    not_running: null,
    cash_on_hand_cents: null,
    cash_as_of: null,
    cash_source_url: null,
    field_meta: fieldMeta,
  });
}

/**
 * The election year whose map a term starting on `start` was elected on: the start's year when it
 * is an even year's November or December, else the even year before it.
 */
export function mapYearOf(start: string): number {
  const year = Number(start.slice(0, 4));
  if (year % 2 === 0) {
    return start.slice(5) >= '11-02' ? year : year - 2;
  }
  return year - 1;
}

/**
 * The election years of the maps a holding from `since` to `until` was held on: from the map of
 * its start to the map in force on its last day. A holding that ends between an even year's
 * election and the end of the next February ends as the successors' terms begin, so its last map
 * is the one before.
 */
export function mapYearsOf(since: string, until: string): readonly number[] {
  const first = mapYearOf(since);
  const year = Number(until.slice(0, 4));
  const day = until.slice(5);
  const atTurnover = year % 2 === 0 ? day >= '11-02' : day <= '02-29';
  const last = Math.max(first, mapYearOf(until) - (atTurnover ? 2 : 0));
  const years: number[] = [];
  for (let y = first; y <= last; y += 2) {
    years.push(y);
  }
  return years;
}

const SENATE_CLASS = /-class-([123])$/;

type PastRow = {
  readonly typeId: 'us-house' | 'us-senate' | 'state-senate' | 'state-house' | 'governor';
  readonly since: string | null;
  readonly until: string;
  readonly office: string | null;
  readonly sourceUrl: string;
  readonly quote: string;
  readonly checkedAt: string;
};

const PAST_COUNT: Readonly<Record<PastRow['typeId'], string>> = {
  'us-house': 'past_us_house',
  'us-senate': 'past_us_senate',
  'state-senate': 'past_state_senate',
  'state-house': 'past_state_house',
  governor: 'past_governor',
};

/** The counts `pastHolders` adds to the stage's counts. */
export const PAST_COUNTS = [
  'past_people',
  'past_us_house',
  'past_us_senate',
  'past_state_senate',
  'past_state_house',
  'past_governor',
  'past_no_office',
  'past_no_start',
  'past_person_unknown',
  'past_conflict',
] as const;

function personFromCongress(member: PastCongressMember, parties: PartiesFile): BPerson {
  const key = `bioguide:${member.bioguide}`;
  const party = [...member.parties].reverse().find((label) => label !== null) ?? null;
  return newPerson({
    key,
    name: member.name.full,
    first: member.name.first,
    middle: member.name.middle,
    last: member.name.last,
    suffix: member.name.suffix,
    party: party === null ? null : normaliseParty(party, parties),
    dataset: CONGRESS_TERMS_DATASET,
  });
}

/**
 * The past holders of the state's seats in Congress, the legislature, and the governorship since
 * 2017, one officeholder row per term or role with `since` and `until`, keyed
 * `<office>|<person>|<since>`. The office is today's office of the seat: a Senate seat by class;
 * a House or legislative district only when two-way 99% overlap holds on every map the holding was
 * held on; the governor office from stage 4's single statewide governor ref. Past governors come
 * from Open States (`retired/`, `executive/`, `legislature/`) first, with verified governor terms
 * filling remaining historical and handover spans and joining existing Congress or Open States
 * identities strictly by ID. Adds to `people` and optional `enwikiTitles`.
 */
export function pastHolders(
  input: PeopleInput,
  history: HolderHistory | undefined,
  people: Map<string, BPerson>,
  activeStatewide: readonly BOfficeholder[] = [],
  enwikiTitles?: Map<string, string>,
): { officeholders: readonly BOfficeholder[]; counts: Record<string, number> } {
  const counts: Record<string, number> = Object.fromEntries(PAST_COUNTS.map((name) => [name, 0]));
  const add = (name: string) => {
    counts[name] = (counts[name] ?? 0) + 1;
  };
  const refs = input.officeRefs.filter(
    (ref) => ref.origin === 's02-known' && ref.jurisdiction_key === 'state:' + input.state,
  );
  const stateKey = `state:${input.state}`;
  const governorOffice = (() => {
    const found = input.officeRefs.filter(
      (ref) =>
        ref.origin === 's04-expand' &&
        ref.jurisdiction_key === stateKey &&
        ref.office_type_id === 'governor',
    );
    const [only] = found;
    return only !== undefined && found.length === 1 && only.seats === 1 ? only.slug : null;
  })();
  const computed = new Set(history?.overlapYears ?? []);
  const senateOffice = (senateClass: 1 | 2 | 3 | null): string | null => {
    if (senateClass === null) return null;
    const found = refs.filter(
      (ref) =>
        ref.office_type_id === 'us-senate' &&
        ref.jurisdiction_key === stateKey &&
        SENATE_CLASS.exec(ref.slug)?.[1] === String(senateClass),
    );
    const [only] = found;
    return only !== undefined && found.length === 1 && only.seats === 1 ? only.slug : null;
  };
  const districtOffice = (
    typeId: PastRow['typeId'],
    layer: 'cd' | 'sldu' | 'sldl',
    geoid: string | null,
    since: string | null,
    until: string,
  ): string | null => {
    if (geoid === null || since === null || history === undefined) return null;
    const keys = new Set<string | undefined>();
    for (const year of mapYearsOf(since, until)) {
      keys.add(
        computed.has(year) ? history.overlap.get(`${String(year)}|${layer}|${geoid}`) : undefined,
      );
    }
    const [key] = keys;
    if (key === undefined || keys.size !== 1) return null;
    const found = refs.filter((ref) => ref.office_type_id === typeId && ref.district_key === key);
    const [only] = found;
    return only !== undefined && found.length === 1 && only.seats === 1 ? only.slug : null;
  };
  const congressRow = (term: CongressTerm, bioguide: string, url: string): PastRow => {
    const office =
      term.type === 'sen'
        ? senateOffice(term.senateClass)
        : districtOffice(
            'us-house',
            'cd',
            term.district === null || term.district < 0 || history === undefined
              ? null
              : `${history.stateFips}${String(term.district).padStart(2, '0')}`,
            term.start,
            term.end,
          );
    return {
      typeId: term.type === 'sen' ? 'us-senate' : 'us-house',
      since: term.start,
      until: term.end,
      office,
      sourceUrl: url,
      quote: `bioguide ${bioguide}, start ${term.start}, end ${term.end}`,
      checkedAt: history?.congressCheckedAt ?? input.now.toISOString(),
    };
  };

  const rows: { personKey: string; row: PastRow }[] = [];
  if (history !== undefined) {
    for (const member of history.currentMembers) {
      const terms = pastTerms(member, true).filter((term) => term.state === input.state);
      if (terms.length === 0) continue;
      const personKey = `bioguide:${member.bioguide}`;
      if (!people.has(personKey)) {
        // A current member is a person of the state they serve today; their name is not in this file.
        add('past_person_unknown');
        continue;
      }
      for (const term of terms) {
        rows.push({ personKey, row: congressRow(term, member.bioguide, LEGISLATORS_YAML_URL) });
      }
    }
    for (const member of history.pastMembers) {
      const terms = pastTerms(member, false).filter((term) => term.state === input.state);
      if (terms.length === 0) continue;
      const person = personFromCongress(member, input.parties);
      if (!people.has(person.source_key)) {
        people.set(person.source_key, person);
        add('past_people');
      }
      for (const term of terms) {
        rows.push({
          personKey: person.source_key,
          row: congressRow(term, member.bioguide, LEGISLATORS_HISTORICAL_URL),
        });
      }
    }
    const mapper = mapperFor(input.state, history.stateFips);
    for (const legislator of history.legislators) {
      if (legislator.state !== input.state) continue;
      const roles = pastLegislativeRoles(legislator, input.today);
      if (roles.length === 0) continue;
      // The archived profile's links need not still belong to this person.
      const person = executivePerson({ ...legislator, links: [] }, input.parties);
      if (!people.has(person.source_key)) {
        people.set(person.source_key, person);
        add('past_people');
      }
      const tree = history.openStatesCommit
        ? OPENSTATES_PEOPLE_TREE.replace('/main/', '/' + history.openStatesCommit + '/')
        : OPENSTATES_PEOPLE_TREE;
      const url = `${tree}/${input.state.toLowerCase()}/${legislator.folder}`;
      for (const role of roles) {
        const until = role.endDate;
        if (until === null) continue;
        const lower = role.type.trim().toLowerCase() === 'lower';
        const typeId = lower ? 'state-house' : 'state-senate';
        const geoid =
          role.district === undefined ? null : mapper(lower ? 'lower' : 'upper', role.district);
        rows.push({
          personKey: person.source_key,
          row: {
            typeId,
            since: role.startDate,
            until,
            office: districtOffice(typeId, lower ? 'sldl' : 'sldu', geoid, role.startDate, until),
            sourceUrl: url,
            quote: `${legislator.id}, ${role.type} ${role.district ?? ''}, start_date ${role.startDate ?? ''}, end_date ${until}`,
            checkedAt: history.openStatesCheckedAt,
          },
        });
      }
    }
  }

  // Past governors: ID-based cross-references so Congress members and Open States executives keep
  // a single canonical person record instead of duplicating under wikidata:.
  const congressByQid = new Map<string, { personKey: string; member?: PastCongressMember }>();
  const congressByBioguide = new Map<string, { personKey: string; member?: PastCongressMember }>();
  for (const src of input.knownSources) {
    if (src.person_key.startsWith('bioguide:')) {
      congressByBioguide.set(src.person_key.slice('bioguide:'.length), {
        personKey: src.person_key,
      });
      if (src.wikidata_qid !== null) {
        congressByQid.set(src.wikidata_qid, { personKey: src.person_key });
      }
    }
  }
  for (const person of people.values()) {
    if (person.source_key.startsWith('bioguide:')) {
      congressByBioguide.set(person.source_key.slice('bioguide:'.length), {
        personKey: person.source_key,
      });
    }
  }
  for (const member of history?.currentMembers ?? []) {
    const key = `bioguide:${member.bioguide}`;
    if (member.wikidata !== undefined && people.has(key) && !congressByQid.has(member.wikidata)) {
      congressByQid.set(member.wikidata, { personKey: key });
    }
  }
  for (const member of history?.pastMembers ?? []) {
    const key = `bioguide:${member.bioguide}`;
    if (!congressByBioguide.has(member.bioguide)) {
      congressByBioguide.set(member.bioguide, { personKey: key, member });
    }
    if (member.ids.wikidata !== undefined && !congressByQid.has(member.ids.wikidata)) {
      congressByQid.set(member.ids.wikidata, { personKey: key, member });
    }
  }

  const openStatesByQid = new Map<string, string>();
  const qidByOpenStates = new Map<string, string>();
  for (const [ocdId, qid] of input.statewideWikidata ?? []) {
    openStatesByQid.set(qid, ocdId);
    qidByOpenStates.set(ocdId, qid);
  }
  const execByOcd = new Map<string, ExecutivePerson>();
  for (const exec of [...input.executives, ...(history?.pastGovernors ?? [])]) {
    if (exec.state !== input.state) continue;
    if (!execByOcd.has(exec.id)) execByOcd.set(exec.id, exec);
    if (exec.wikidataQid !== undefined) {
      if (!openStatesByQid.has(exec.wikidataQid)) openStatesByQid.set(exec.wikidataQid, exec.id);
      if (!qidByOpenStates.has(exec.id)) qidByOpenStates.set(exec.id, exec.wikidataQid);
    }
  }

  const ensureCongressPerson = (found: {
    personKey: string;
    member?: PastCongressMember;
  }): string | null => {
    if (people.has(found.personKey)) return found.personKey;
    if (found.member !== undefined) {
      const person = personFromCongress(found.member, input.parties);
      people.set(person.source_key, person);
      add('past_people');
      return person.source_key;
    }
    return null;
  };

  const stateGovernorTerms = (input.governorTerms ?? []).filter(
    (entry) => entry.state === input.state,
  );
  const openStatesGovernorSpans: { since: string; until: string }[] = [];
  const tree = history?.openStatesCommit
    ? OPENSTATES_PEOPLE_TREE.replace('/main/', '/' + history.openStatesCommit + '/')
    : OPENSTATES_PEOPLE_TREE;
  const govCheckedAt = history?.openStatesCheckedAt ?? input.now.toISOString();

  // Part A: past governors from the Open States tarball (`retired/`, `executive/`, `legislature/`).
  for (const gov of history?.pastGovernors ?? []) {
    if (gov.state !== input.state) continue;
    const roles = pastGovernorRoles(gov, input.today, {
      retired: gov.folder === 'retired',
      includeEndedToday: true,
    });
    if (roles.length === 0) continue;
    const spans = mergeGovernorRoleSpans(roles);
    const govQid = gov.wikidataQid ?? qidByOpenStates.get(gov.id);
    const congressMatch =
      (gov.bioguideId !== undefined ? congressByBioguide.get(gov.bioguideId) : undefined) ??
      (govQid !== undefined ? congressByQid.get(govQid) : undefined);
    let personKey = congressMatch !== undefined ? ensureCongressPerson(congressMatch) : null;
    if (personKey === null) {
      const person = executivePerson({ ...gov, links: [] }, input.parties);
      personKey = person.source_key;
      if (!people.has(personKey)) {
        people.set(personKey, person);
        add('past_people');
      }
    }
    const url = `${tree}/${input.state.toLowerCase()}/${gov.folder}`;
    for (const span of spans) {
      const checkedTerm =
        govQid === undefined
          ? undefined
          : stateGovernorTerms.find(
              (entry) =>
                entry.person_id === govQid &&
                entry.until !== null &&
                Math.abs(dayNumber(entry.until) - dayNumber(span.until)) <=
                  CITED_HANDOVER_TOLERANCE_DAYS,
            );
      const effectiveUntil = checkedTerm?.until ?? span.until;
      if (effectiveUntil > input.today) continue;
      if (span.since !== null && governorOffice !== null && span.since < effectiveUntil) {
        openStatesGovernorSpans.push({ since: span.since, until: effectiveUntil });
      }
      rows.push({
        personKey,
        row: {
          typeId: 'governor',
          since: span.since,
          until: effectiveUntil,
          office: governorOffice,
          sourceUrl: url,
          quote: `${gov.id}, governor, start_date ${span.since ?? ''}, end_date ${effectiveUntil}`,
          checkedAt: govCheckedAt,
        },
      });
    }
  }

  // Part B: verified governor terms table filling states and intervals Open States did not cover.
  for (const term of stateGovernorTerms) {
    const termUntil = term.until;
    if (termUntil === null || termUntil > input.today) continue;
    if (openStatesGovernorSpans.some((span) => span.since < termUntil && span.until > term.since)) {
      continue;
    }
    let personKey: string | null = null;
    const congressMatch = congressByQid.get(term.person_id);
    if (congressMatch !== undefined) {
      personKey = ensureCongressPerson(congressMatch);
    }
    if (personKey === null) {
      const ocdId = openStatesByQid.get(term.person_id);
      if (ocdId !== undefined) {
        const key = `openstates:${ocdId}`;
        if (people.has(key)) {
          personKey = key;
        } else {
          const exec = execByOcd.get(ocdId);
          if (exec !== undefined) {
            const person = executivePerson({ ...exec, links: [] }, input.parties);
            people.set(person.source_key, person);
            add('past_people');
            personKey = person.source_key;
          }
        }
      }
    }
    if (personKey === null) {
      const labelInfo = input.governorLabels?.get(term.person_id);
      if (labelInfo !== undefined) {
        const person = wikidataLabeledPerson(term.person_id, labelInfo.label);
        if (!people.has(person.source_key)) {
          people.set(person.source_key, person);
          add('past_people');
        }
        if (labelInfo.enwikiTitle !== null && enwikiTitles !== undefined) {
          enwikiTitles.set(person.source_key, labelInfo.enwikiTitle);
        }
        personKey = person.source_key;
      }
    }
    if (personKey === null) {
      add('past_person_unknown');
      continue;
    }
    rows.push({
      personKey,
      row: {
        typeId: 'governor',
        since: term.since,
        until: termUntil,
        office: governorOffice,
        sourceUrl: wikidataItemUrl(term.person_id),
        quote: `${term.person_id}: position held ${term.position_id}, start time ${term.since}, end time ${termUntil}`,
        checkedAt: govCheckedAt,
      },
    });
  }

  // Discard identical source lines, then withhold both sides of a disputed
  // interval. Consecutive terms may share their turnover date.
  const unique = new Map(rows.map((item) => [JSON.stringify(item), item]));
  const placed = [...unique.values()].filter(
    ({ row }) => row.since !== null && row.office !== null,
  );
  const allActive: readonly BOfficeholder[] = [...(history?.active ?? []), ...activeStatewide];
  const officeholders: BOfficeholder[] = [];
  for (const { personKey, row } of unique.values()) {
    if (row.since === null) {
      add('past_no_start');
      continue;
    }
    if (row.office === null) {
      add('past_no_office');
      continue;
    }
    const since = row.since;
    const endedTooLate =
      row.typeId === 'governor' ? row.until > input.today : row.until >= input.today;
    if (
      !IsoDateSchema.safeParse(since).success ||
      !IsoDateSchema.safeParse(row.until).success ||
      since >= row.until ||
      endedTooLate ||
      allActive.some(
        (h) =>
          h.office_key === row.office &&
          (h.since === null
            ? h.person_key === personKey
            : h.since < row.until || (h.since === row.until && h.person_key === personKey)),
      ) ||
      placed.some(
        (other) =>
          other.row !== row &&
          (other.row.office === row.office ||
            (other.personKey === personKey &&
              row.typeId !== 'governor' &&
              other.row.typeId !== 'governor')) &&
          other.row.since !== null &&
          other.row.since < row.until &&
          other.row.until > since,
      )
    ) {
      add('past_conflict');
      continue;
    }
    const sourceKey = `${row.office}|${personKey}|${row.since}`;
    const dates = holderDates(
      sourceKey,
      {
        since: row.since,
        termEnd: null,
        sourceUrl: row.sourceUrl,
        sinceQuote: row.quote,
        termEndQuote: '',
        checkedAt: row.checkedAt,
      },
      null,
      input.now,
    );
    officeholders.push(
      BOfficeholderSchema.parse({
        source_key: sourceKey,
        office_key: row.office,
        person_key: personKey,
        seat_label: null,
        since: row.since,
        until: row.until,
        term_end: null,
        seat_up_next: null,
        term_limited: null,
        not_running: null,
        cash_on_hand_cents: null,
        cash_as_of: null,
        cash_source_url: null,
        field_meta: dates.field_meta,
      }),
    );
    add(PAST_COUNT[row.typeId]);
  }
  return { officeholders, counts };
}

type CertifiedStatewideWinner = {
  readonly name: string;
  readonly first: string | null;
  readonly middle: string | null;
  readonly last: string | null;
  readonly suffix: string | null;
  readonly party: string | null;
  readonly startDate: string;
  readonly termEnd: string | null;
  readonly sourceUrl: string;
  readonly quote: string;
  readonly checkedAt: string;
};

/**
 * Extracts certified general-election winners whose statutory term has started on or before
 * `input.today`. Never returns winners before their statutory handover day.
 */
function certifiedStatewideWinners(
  input: PeopleInput,
  entry: OfficeEntry,
  ref: OfficeRefRow,
): readonly CertifiedStatewideWinner[] {
  const rows = (input.certifiedResults ?? [])
    .filter(
      (row) =>
        row.office_key === ref.slug &&
        row.certified &&
        row.kind === 'general' &&
        row.candidates !== null &&
        row.source_url !== null,
    )
    .sort((a, b) => byteOrder(b.election_date, a.election_date));

  for (const row of rows) {
    const electionYear = Number(row.election_date.slice(0, 4));
    let startDate: string | null = null;
    if (entry.term_start !== null) {
      try {
        startDate = termStartDate(entry.term_start.value, electionYear, {
          electionDate: row.election_date,
        });
      } catch {
        startDate = null;
      }
    }
    if (startDate === null) {
      startDate = row.takes_office_on ?? null;
    }
    if (startDate === null || input.today < startDate) {
      continue;
    }

    let termEnd: string | null = null;
    if (entry.term_start !== null && entry.term_years !== null) {
      try {
        termEnd = termEndFor(entry.term_start.value, electionYear + entry.term_years.value);
      } catch {
        termEnd = null;
      }
    }

    const winners: CertifiedStatewideWinner[] = [];
    for (const candidate of row.candidates ?? []) {
      if (!candidate.winner || looksPersonal(candidate.name)) continue;
      const parsed = holderName(candidate.name);
      if (parsed === null || parsed.first === null || parsed.last === null) continue;
      winners.push({
        name: parsed.full,
        first: parsed.first,
        middle: parsed.middle,
        last: parsed.last,
        suffix: parsed.suffix,
        party: candidate.party,
        startDate,
        termEnd,
        sourceUrl: row.source_url ?? '',
        quote: `Certified ${row.election_date} general election winner: ${parsed.full}`,
        checkedAt: row.checked_at ?? input.now.toISOString(),
      });
    }
    if (winners.length > 0) {
      return winners;
    }
  }
  return [];
}

function stablePersonSuffix(first: string | null, last: string | null, fullName: string): string {
  const fromParts = sourceKeyName(first, last);
  if (fromParts !== null && fromParts !== '') return fromParts;
  return fullName
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '');
}

/**
 * Stage 9's people, aliases, statewide and roster officeholders and photo candidates for one state.
 * Stage 2's people are re-emitted unchanged (their officeholders stay stage 2's); a statewide office
 * with more holders than seats gets none (never a guess); co-op directors and roster people get no
 * photo candidate (D-333).
 */
export function buildHolders(input: PeopleInput): HoldersOutput {
  const counts: Record<string, number> = {
    statewide: 0,
    executives: 0,
    executive_ambiguous: 0,
    michigan_boards: 0,
    incoming_statewide: 0,
    wikidata: 0,
    wikidata_ambiguous: 0,
    holders_since_known: 0,
    holders_term_end_known: 0,
    holders_term_end_agree: 0,
    holders_term_end_conflict: 0,
  };
  const conflicts: ConflictRow[] = [];
  const partyEvidence = new Map<string, PartyEvidence[]>();
  const people = new Map<string, BPerson>();
  for (const person of [...input.knownPeople, ...input.coopPeople]) {
    if (!people.has(person.source_key)) {
      people.set(person.source_key, person);
    }
  }
  const sources = new Map(input.knownSources.map((row) => [row.person_key, row]));
  const candidates = new Map<
    string,
    { bioguide: string | null; titles: string[]; commonsFiles: string[] }
  >();
  for (const person of input.knownPeople) {
    const row = sources.get(person.source_key);
    candidates.set(person.source_key, {
      bioguide: row?.bioguide ?? null,
      titles: titlesOf(row?.wikipedia_urls ?? []),
      commonsFiles: [],
    });
  }
  const addCandidateTitles = (
    key: string,
    titles: readonly string[],
    commonsFiles: readonly string[] = [],
  ) => {
    const known = candidates.get(key);
    if (known === undefined) {
      candidates.set(key, {
        bioguide: null,
        titles: [...titles],
        commonsFiles: [...commonsFiles],
      });
      return;
    }
    for (const title of titles) {
      if (!known.titles.includes(title)) {
        known.titles.push(title);
      }
    }
    for (const file of commonsFiles) {
      if (!known.commonsFiles.includes(file)) {
        known.commonsFiles.push(file);
      }
    }
  };

  const officeholders = new Map<string, BOfficeholder>();
  const stateOffices = statewideOffices(input.state, input.template, input.officeRefs);

  // Build verified incoming statewide officer records once per state (statutory term_start
  // always takes precedence over raw list dates; multi-seat offices keep seat in their key).
  const incomingByOfficeKey = new Map<string, IncomingOfficeholderRecord[]>();
  if ((input.incomingStatewide?.length ?? 0) > 0) {
    const entriesByOfficeTitle = new Map<string, OfficeEntry>();
    for (const { entry } of stateOffices) {
      entriesByOfficeTitle.set(entry.title.toLowerCase().trim(), entry);
      entriesByOfficeTitle.set(entry.key.replace(/-/gu, ' ').toLowerCase().trim(), entry);
    }
    const todayYear = Number(input.today.slice(0, 4));
    const electionYear = todayYear % 2 === 0 ? todayYear : todayYear - 1;
    const builtIncoming = buildIncomingStatewideRecords({
      state: input.state,
      electionYear,
      incoming: input.incomingStatewide ?? [],
      entriesByOfficeTitle,
    });
    for (const disc of builtIncoming.dateDiscrepancies) {
      conflicts.push({
        table: 'officeholders',
        row_key: disc.entity_key,
        field: disc.field,
        chosen: {
          value: disc.value_a,
          source_url: disc.source_a.startsWith('https://') ? disc.source_a : null,
          checked_at: input.now.toISOString(),
        },
        others: [
          {
            value: disc.value_b,
            source_url: disc.source_b.startsWith('https://') ? disc.source_b : null,
            quote: `${disc.entity_key}: listed ${disc.value_b} vs statutory ${disc.value_a}`,
            checked_at: input.now.toISOString(),
          },
        ],
      });
    }
    for (const rec of builtIncoming.records) {
      const list = incomingByOfficeKey.get(rec.officeKey) ?? [];
      list.push(rec);
      incomingByOfficeKey.set(rec.officeKey, list);
    }
  }

  for (const { entry, ref } of stateOffices) {
    const correction = statewideCorrectionFor(input.state, entry.key, input.today);
    if (correction !== null) {
      const correctedPerson = newPerson({
        key: correction.personKey,
        name: correction.name,
        first: correction.first,
        middle: null,
        last: correction.last,
        suffix: null,
        party: normaliseParty(correction.party, input.parties),
        dataset: correction.dataset,
      });
      if (!people.has(correctedPerson.source_key)) {
        people.set(correctedPerson.source_key, correctedPerson);
      }
      if (!partyEvidence.has(correctedPerson.source_key)) {
        partyEvidence.set(correctedPerson.source_key, [
          {
            family: 'state',
            partyKey: correction.party,
            label: correction.partyLabel,
            sourceUrl: correction.sourceUrl,
            quote: correction.partyQuote,
            checkedAt: input.now.toISOString(),
            effectiveDate: correction.since,
            rank: PARTY_LABEL_RANK.datasets,
          },
        ]);
      }
      const correctionDates = holderDates(
        `${ref.slug}|${correctedPerson.source_key}|`,
        {
          since: correction.since,
          termEnd: correction.termEnd,
          sourceUrl: correction.sourceUrl,
          sinceQuote: correction.sinceQuote,
          termEndQuote: correction.termEndQuote,
          checkedAt: input.now.toISOString(),
        },
        statewideRule(input, entry, ref),
        input.now,
      );
      const row = officeholder(ref, correctedPerson.source_key, correctionDates, null);
      if (!officeholders.has(row.source_key)) {
        if (correctionDates.since !== null) {
          counts.holders_since_known = (counts.holders_since_known ?? 0) + 1;
        }
        if (correctionDates.term_end !== null) {
          counts.holders_term_end_known = (counts.holders_term_end_known ?? 0) + 1;
        }
        if (correctionDates.agree) {
          counts.holders_term_end_agree = (counts.holders_term_end_agree ?? 0) + 1;
        }
        if (correctionDates.conflict !== null) {
          counts.holders_term_end_conflict = (counts.holders_term_end_conflict ?? 0) + 1;
          conflicts.push(correctionDates.conflict);
        }
        officeholders.set(row.source_key, row);
        counts.statewide = (counts.statewide ?? 0) + 1;
        counts.executives = (counts.executives ?? 0) + 1;
      }
      continue;
    }

    // Michigan's four constitutionally elected statewide education boards (8 seats each = 32 total).
    if (
      input.state === 'MI' &&
      isMichiganStatewideBoardKey(entry.key) &&
      (input.michiganBoards?.length ?? 0) > 0
    ) {
      const boardMembers = (input.michiganBoards ?? []).filter((m) => m.templateKey === entry.key);
      if (boardMembers.length > 0) {
        const certified = certifiedStatewideWinners(input, entry, ref);
        type BoardSeatEntry = {
          readonly name: string;
          readonly first: string | null;
          readonly middle: string | null;
          readonly last: string | null;
          readonly suffix: string | null;
          readonly party: string | null;
          readonly since: string | null;
          readonly termEnd: string | null;
          readonly sourceUrl: string;
          readonly quote: string;
          readonly checkedAt: string;
          readonly dataset: string;
        };

        const seated: BoardSeatEntry[] = [];
        for (const member of boardMembers) {
          // Keep every sitting member until their statutory term end (MCL 168.289: Jan 1).
          if (input.today >= member.statutoryTermEnd) continue;
          const matchingWinner = certified.find((w) =>
            samePersonByFamilyAndInitial(member.holder.full, w.name),
          );
          seated.push({
            name: member.holder.full,
            first: member.holder.first,
            middle: member.holder.middle,
            last: member.holder.last,
            suffix: member.holder.suffix,
            party: matchingWinner?.party ?? member.party,
            since: null,
            termEnd: matchingWinner?.termEnd ?? member.termEnd,
            sourceUrl: matchingWinner?.sourceUrl ?? member.sourceUrl,
            quote: matchingWinner?.quote ?? member.quote,
            checkedAt: matchingWinner?.checkedAt ?? input.now.toISOString(),
            dataset: matchingWinner ? 's07-results' : 'mi-manual-statewide-boards',
          });
        }

        // Priority 1 on/after handover: official certified election winners (never overwrite them).
        for (const winner of certified) {
          if (seated.some((s) => samePersonByFamilyAndInitial(s.name, winner.name))) continue;
          if (seated.length >= ref.seats) break;
          seated.push({
            name: winner.name,
            first: winner.first,
            middle: winner.middle,
            last: winner.last,
            suffix: winner.suffix,
            party: winner.party,
            since: winner.startDate,
            termEnd: winner.termEnd,
            sourceUrl: winner.sourceUrl,
            quote: winner.quote,
            checkedAt: winner.checkedAt,
            dataset: 's07-results',
          });
        }

        // Priority 2 on/after handover: incoming second-source list fills ONLY empty turned-over
        // seats when no certified winners are on file yet. Never runs before statutory start day.
        if (certified.length === 0 && seated.length < ref.seats) {
          for (const rec of incomingByOfficeKey.get(entry.key) ?? []) {
            if (seated.length >= ref.seats) break;
            if (seated.some((s) => samePersonByFamilyAndInitial(s.name, rec.holderName))) continue;
            const decision = evaluateIncomingHandover(rec, {
              today: input.today,
              currentHolderName: null,
              officePageStillShowsIncumbent: false,
            });
            if (decision.status !== 'ready_to_seat') continue;
            const parsed = holderName(rec.holderName);
            if (parsed === null || parsed.first === null || parsed.last === null) continue;
            seated.push({
              name: parsed.full,
              first: parsed.first,
              middle: parsed.middle,
              last: parsed.last,
              suffix: parsed.suffix,
              party: rec.party,
              since: rec.startDate,
              termEnd: rec.termEnd,
              sourceUrl: rec.statutorySourceUrl ?? rec.listSourceUrl,
              quote: `${rec.officeTitle} — ${parsed.full}, starts ${rec.startDate ?? ''}`,
              checkedAt: input.now.toISOString(),
              dataset: 'wikipedia-statewide-officials',
            });
            counts.incoming_statewide = (counts.incoming_statewide ?? 0) + 1;
          }
        }

        if (seated.length > ref.seats) {
          counts.executive_ambiguous = (counts.executive_ambiguous ?? 0) + 1;
          continue;
        }

        for (const item of seated) {
          const idPart = stablePersonSuffix(item.first, item.last, item.name);
          const personKey = `state:MI:${entry.key}:${idPart}`;
          const personRow = newPerson({
            key: personKey,
            name: item.name,
            first: item.first,
            middle: item.middle,
            last: item.last,
            suffix: item.suffix,
            party: item.party === null ? null : normaliseParty(item.party, input.parties),
            dataset: item.dataset,
          });
          if (!people.has(personRow.source_key)) {
            people.set(personRow.source_key, personRow);
          }
          const fieldMeta: FieldMetaMap = {
            person: {
              source_url: item.sourceUrl,
              quote: item.quote,
              confidence: 'medium',
              checked_at: item.checkedAt,
            },
          };
          if (item.since !== null) {
            fieldMeta['since'] = {
              source_url: item.sourceUrl,
              quote: item.quote,
              confidence: 'medium',
              checked_at: item.checkedAt,
              ...(entry.term_start ? { rule_citation: entry.term_start.citation } : {}),
            };
          }
          if (item.termEnd !== null) {
            fieldMeta['term_end'] = {
              source_url: item.sourceUrl,
              quote: item.quote,
              confidence: 'medium',
              checked_at: item.checkedAt,
              ...(entry.term_start ? { rule_citation: entry.term_start.citation } : {}),
            };
          }
          const row = BOfficeholderSchema.parse({
            source_key: `${ref.slug}|${personKey}|`,
            office_key: ref.slug,
            person_key: personKey,
            seat_label: null,
            since: item.since,
            until: null,
            term_end: item.termEnd,
            seat_up_next: null,
            term_limited: null,
            not_running: null,
            cash_on_hand_cents: null,
            cash_as_of: null,
            cash_source_url: null,
            field_meta: fieldMeta,
          });
          if (!officeholders.has(row.source_key)) {
            officeholders.set(row.source_key, row);
            counts.statewide = (counts.statewide ?? 0) + 1;
            counts.michigan_boards = (counts.michigan_boards ?? 0) + 1;
            if (item.since !== null) {
              counts.holders_since_known = (counts.holders_since_known ?? 0) + 1;
            }
            if (item.termEnd !== null) {
              counts.holders_term_end_known = (counts.holders_term_end_known ?? 0) + 1;
            }
          }
        }
        continue;
      }
    }

    const role = executiveRoleOf(entry);
    const held: {
      person: BPerson;
      titles: readonly string[];
      commonsFiles: readonly string[];
      source: HolderDateSource | null;
      termEnded: { readonly date: string; readonly meta: FieldMetaRow } | null;
    }[] = [];
    let matchedExecutive = false;
    if (role !== null) {
      const execSourceUrl = `${OPENSTATES_PEOPLE_TREE}/${input.state.toLowerCase()}/executive`;
      const stateGovTerms =
        role === 'governor'
          ? (input.governorTerms ?? []).filter((t) => t.state === input.state && t.until !== null)
          : [];
      const resolveExecutive = (person: ExecutivePerson) => {
        const ordered = [...person.roles].sort((a, b) => {
          const left = a.startDate ?? '';
          const right = b.startDate ?? '';
          return left < right ? -1 : left > right ? 1 : 0;
        });
        const personQid =
          role === 'governor'
            ? (person.wikidataQid ?? input.statewideWikidata?.get(person.id))
            : undefined;
        let currentAt = -1;
        let holdAt = -1;
        let holdEndDate: string | null = null;
        let holdMeta: FieldMetaRow | null = null;
        for (let i = 0; i < ordered.length; i += 1) {
          const r = ordered[i];
          if (r === undefined) continue;
          if (executiveOfficeType(r.type) !== role) continue;
          if (r.startDate !== null && r.startDate > input.today) continue;
          const cited = citedHandoverForEnd(input, entry, r.endDate);
          const checkedTerm =
            cited === null && personQid !== undefined
              ? stateGovTerms.find(
                  (t) =>
                    t.person_id === personQid &&
                    t.until !== null &&
                    (r.endDate === null
                      ? r.startDate === null || r.startDate <= t.until
                      : Math.abs(dayNumber(t.until) - dayNumber(r.endDate)) <=
                        CITED_HANDOVER_TOLERANCE_DAYS),
                )
              : undefined;
          const hasHandoverCutoff = cited !== null || checkedTerm !== undefined;
          const effectiveEnd = cited?.date ?? checkedTerm?.until ?? r.endDate;
          // When the template cites a start day or the verified governor table fixes a handover
          // day, the outgoing term is current before that day and ended on or after it; otherwise
          // the archive end_date is inclusive.
          if (
            effectiveEnd === null ||
            (hasHandoverCutoff ? input.today < effectiveEnd : effectiveEnd >= input.today)
          ) {
            currentAt = i;
          } else if (
            effectiveEnd === input.today ||
            isWithinRoleHold(r, input.today, EXECUTIVE_HOLD_DAYS, effectiveEnd)
          ) {
            if (holdEndDate === null || effectiveEnd >= holdEndDate) {
              holdAt = i;
              holdEndDate = effectiveEnd;
              holdMeta =
                cited?.meta ??
                (checkedTerm !== undefined
                  ? {
                      source_url: wikidataItemUrl(checkedTerm.person_id),
                      quote: `${checkedTerm.person_id}: position held ${checkedTerm.position_id}, start time ${checkedTerm.since}, end time ${effectiveEnd}`,
                      confidence: 'medium',
                      checked_at: input.now.toISOString(),
                    }
                  : {
                      source_url: execSourceUrl,
                      quote: `${person.id}, end_date ${effectiveEnd}`,
                      confidence: 'medium',
                      checked_at: input.now.toISOString(),
                    });
            }
          }
        }
        if (currentAt >= 0) {
          return {
            kind: 'current' as const,
            person,
            terms: executiveRunAt(ordered, currentAt, role),
            termEnded: null,
          };
        }
        if (holdAt >= 0 && holdEndDate !== null && holdMeta !== null) {
          return {
            kind: 'held' as const,
            person,
            terms: executiveRunAt(ordered, holdAt, role),
            termEnded: { date: holdEndDate, meta: holdMeta },
          };
        }
        return null;
      };

      const resolved = input.executives
        .map(resolveExecutive)
        .filter((item): item is NonNullable<typeof item> => item !== null);
      const currentExecs = resolved.filter((item) => item.kind === 'current');
      let selectedExecs: typeof resolved = currentExecs;
      if (selectedExecs.length === 0) {
        const heldExecs = resolved.filter((item) => item.kind === 'held');
        let latestEnd: string | null = null;
        for (const item of heldExecs) {
          if (latestEnd === null || item.termEnded.date > latestEnd) {
            latestEnd = item.termEnded.date;
          }
        }
        if (latestEnd !== null) {
          selectedExecs = heldExecs.filter((item) => item.termEnded.date === latestEnd);
        }
      }
      if (selectedExecs.length > ref.seats) {
        counts.executive_ambiguous = (counts.executive_ambiguous ?? 0) + 1;
        continue;
      }
      if (selectedExecs.length > 0) {
        matchedExecutive = true;
        for (const item of selectedExecs) {
          const row = executivePerson(item.person, input.parties);
          const qid = input.statewideWikidata?.get(item.person.id);
          const media = qid === undefined ? undefined : input.executiveMedia?.get(qid);
          const titles = titlesOf([...item.person.links, ...item.person.sources]);
          if (media?.enwikiTitle && !titles.includes(media.enwikiTitle)) {
            titles.push(media.enwikiTitle);
          }
          held.push({
            person: row,
            titles,
            commonsFiles: media?.commonsFiles ?? [],
            source: executiveSource(item.person, role, input, item.terms),
            termEnded: item.termEnded,
          });
          const partyItem = executivePartyEvidence(item.person, {
            state: input.state,
            checkedAt: input.now.toISOString(),
            parties: input.parties,
          });
          if (partyItem !== null && !partyEvidence.has(row.source_key)) {
            partyEvidence.set(row.source_key, [partyItem]);
          }
          if (item.kind === 'held') {
            counts.executives_held = (counts.executives_held ?? 0) + 1;
          }
        }
        counts.executives = (counts.executives ?? 0) + selectedExecs.length;
      }
    }
    if (!matchedExecutive && entry.wikidata_position !== null) {
      const holders = input.wikidata.get(entry.key);
      if (holders === undefined) {
        continue;
      }
      if (holders.length > ref.seats) {
        counts.wikidata_ambiguous = (counts.wikidata_ambiguous ?? 0) + 1;
        continue;
      }
      for (const holder of holders) {
        held.push({
          person: wikidataPerson(holder),
          titles: holder.enwikiTitle === null ? [] : [holder.enwikiTitle],
          commonsFiles: [],
          source: null,
          termEnded: null,
        });
      }
      counts.wikidata = (counts.wikidata ?? 0) + holders.length;
    }
    // Apply verified incoming statewide officers for empty/turned-over seats on or after their
    // cited statutory start date, never overwriting sitting official holders or certified winners.
    const incomingForOffice = incomingByOfficeKey.get(entry.key) ?? [];
    if (incomingForOffice.length > 0) {
      const certifiedForOffice = certifiedStatewideWinners(input, entry, ref);
      for (const rec of incomingForOffice) {
        if (held.some((h) => samePersonByFamilyAndInitial(h.person.name, rec.holderName))) {
          continue;
        }
        if (certifiedForOffice.some((w) => !samePersonByFamilyAndInitial(w.name, rec.holderName))) {
          continue;
        }
        if (held.length >= ref.seats) {
          const decision = evaluateIncomingHandover(rec, {
            today: input.today,
            currentHolderName: held[0]?.person.name ?? null,
            officePageStillShowsIncumbent: true,
            officePageUrl: held[0]?.source?.sourceUrl ?? null,
          });
          if (decision.status === 'held_pending_office_page') {
            conflicts.push({
              table: 'officeholders',
              row_key: decision.conflict.entity_key,
              field: decision.conflict.field,
              chosen: {
                value: decision.conflict.value_a,
                source_url: decision.conflict.source_a.startsWith('https://')
                  ? decision.conflict.source_a
                  : null,
                checked_at: input.now.toISOString(),
              },
              others: [
                {
                  value: decision.conflict.value_b,
                  source_url: decision.conflict.source_b.startsWith('https://')
                    ? decision.conflict.source_b
                    : null,
                  quote: `${decision.conflict.entity_key}: incoming ${decision.conflict.value_b}`,
                  checked_at: input.now.toISOString(),
                },
              ],
            });
          }
          continue;
        }
        const decision = evaluateIncomingHandover(rec, {
          today: input.today,
          currentHolderName: null,
          officePageStillShowsIncumbent: false,
        });
        if (decision.status !== 'ready_to_seat') continue;
        const parsed = holderName(rec.holderName);
        if (parsed === null || parsed.first === null || parsed.last === null) continue;
        const seatScopedKey = statewideSeatKey(input.state, entry.key, rec.seat);
        const personKey = `state:${seatScopedKey}:${stablePersonSuffix(parsed.first, parsed.last, parsed.full)}`;
        const personRow = newPerson({
          key: personKey,
          name: parsed.full,
          first: parsed.first,
          middle: parsed.middle,
          last: parsed.last,
          suffix: parsed.suffix,
          party: rec.party === null ? null : normaliseParty(rec.party, input.parties),
          dataset: 'wikipedia-statewide-officials',
        });
        held.push({
          person: personRow,
          titles: [],
          commonsFiles: [],
          source: {
            since: rec.startDate,
            termEnd: rec.termEnd,
            sourceUrl: rec.statutorySourceUrl ?? rec.listSourceUrl,
            sinceQuote: `${rec.officeTitle} — ${parsed.full}, starts ${rec.startDate ?? ''}`,
            termEndQuote: `${rec.officeTitle} — ${parsed.full}, term ends ${rec.termEnd ?? ''}`,
            checkedAt: input.now.toISOString(),
          },
          termEnded: null,
        });
        counts.incoming_statewide = (counts.incoming_statewide ?? 0) + 1;
      }
    }

    const rule = !matchedExecutive ? null : statewideRule(input, entry, ref);
    for (const { person, titles, commonsFiles, source, termEnded } of held) {
      if (!people.has(person.source_key)) {
        people.set(person.source_key, person);
      }
      addCandidateTitles(person.source_key, titles, commonsFiles);
      const rowKey = `${ref.slug}|${person.source_key}|`;
      const rawDates =
        source === null
          ? null
          : holderDates(rowKey, source, termEnded === null ? rule : null, input.now);
      const dates =
        rawDates === null || source === null
          ? rawDates
          : preferStatutoryExecutiveTermEnd({
              rowKey,
              dates: rawDates,
              source,
              entry,
              rule: termEnded === null ? rule : null,
              termEnded,
            });
      const row = officeholder(ref, person.source_key, dates, termEnded);
      if (!officeholders.has(row.source_key)) {
        if (dates !== null) {
          if (dates.since !== null)
            counts.holders_since_known = (counts.holders_since_known ?? 0) + 1;
          if (dates.term_end !== null) {
            counts.holders_term_end_known = (counts.holders_term_end_known ?? 0) + 1;
          }
          if (dates.agree) counts.holders_term_end_agree = (counts.holders_term_end_agree ?? 0) + 1;
          if (dates.conflict !== null) {
            counts.holders_term_end_conflict = (counts.holders_term_end_conflict ?? 0) + 1;
            conflicts.push(dates.conflict);
          }
        }
        officeholders.set(row.source_key, row);
        counts.statewide = (counts.statewide ?? 0) + 1;
      }
    }
  }

  // ID-based Congress cross-references (shared with past governors) so a current or former member
  // of Congress who serves as mayor keeps one canonical `bioguide:` person record.
  const congressByQid = new Map<string, { personKey: string; member?: PastCongressMember }>();
  const congressByBioguide = new Map<string, { personKey: string; member?: PastCongressMember }>();
  for (const src of input.knownSources) {
    if (src.person_key.startsWith('bioguide:')) {
      congressByBioguide.set(src.person_key.slice('bioguide:'.length), {
        personKey: src.person_key,
      });
      if (src.wikidata_qid !== null) {
        congressByQid.set(src.wikidata_qid, { personKey: src.person_key });
      }
    }
  }
  for (const person of people.values()) {
    if (person.source_key.startsWith('bioguide:')) {
      congressByBioguide.set(person.source_key.slice('bioguide:'.length), {
        personKey: person.source_key,
      });
    }
  }
  for (const member of input.history?.currentMembers ?? []) {
    const key = `bioguide:${member.bioguide}`;
    if (member.wikidata !== undefined && people.has(key) && !congressByQid.has(member.wikidata)) {
      congressByQid.set(member.wikidata, { personKey: key });
    }
  }
  for (const member of input.history?.pastMembers ?? []) {
    const key = `bioguide:${member.bioguide}`;
    if (!congressByBioguide.has(member.bioguide)) {
      congressByBioguide.set(member.bioguide, { personKey: key, member });
    }
    if (member.ids.wikidata !== undefined && !congressByQid.has(member.ids.wikidata)) {
      congressByQid.set(member.ids.wikidata, { personKey: key, member });
    }
  }
  const municipalPersonKeys = new Map<string, string>();

  // Open States municipal mayors (`data/<st>/municipalities/*.yml`), matched unambiguously by
  // normalized city name to stage 4 mayor offices.
  counts.municipal_mayors = 0;
  counts.municipal_ambiguous = 0;
  const municipalities = input.municipalities ?? [];
  const jurisdictions = input.jurisdictions ?? [];
  if (municipalities.length > 0 && jurisdictions.length > 0) {
    const cityByNorm = new Map<string, string | null>();
    for (const j of jurisdictions) {
      if (j.kind !== 'city' || j.state !== input.state) continue;
      const norm = normalizePlaceName(j.name);
      if (norm === '') continue;
      cityByNorm.set(norm, cityByNorm.has(norm) ? null : j.source_key);
    }
    const mayorRefByJurisdiction = mayorRefs(input);
    const ambiguousCities = new Set<string>();
    type MayorCandidate = {
      ref: OfficeRefRow;
      person: MunicipalityPerson;
      startDate: string | null;
      endDate: string | null;
      heldTermEndedOn: string | null;
    };
    const holdersByOffice = new Map<string, MayorCandidate[]>();
    const heldByOffice = new Map<string, MayorCandidate[]>();
    for (const person of municipalities) {
      if (person.state !== input.state) continue;
      const badDates = person.roles.some(
        ({ startDate, endDate }) =>
          (startDate !== null && !municipalDate.safeParse(startDate).success) ||
          (endDate !== null && !municipalDate.safeParse(endDate).success) ||
          (startDate !== null && endDate !== null && startDate > endDate),
      );
      const current = person.roles.filter((role) => isCurrentRole(role, input.today));
      const first = current[0];
      if (first !== undefined) {
        // Only identical copies of a single current assignment can share the proof.
        const ambiguous =
          current.some(
            (other) =>
              other.type !== first.type ||
              other.jurisdictionId !== first.jurisdictionId ||
              other.startDate !== first.startDate ||
              other.endDate !== first.endDate,
          ) || badDates;
        for (const role of current) {
          if (role.type !== 'mayor' || role.placeSlug === null) continue;
          const norm = normalizePlaceName(role.placeName ?? role.placeSlug);
          const jKey = cityByNorm.get(norm);
          if (jKey === undefined || jKey === null) continue;
          const ref = mayorRefByJurisdiction.get(jKey);
          if (ref === undefined) continue;
          if (
            ref === null ||
            ambiguous ||
            role.jurisdictionId.toLowerCase() !==
              `ocd-jurisdiction/country:us/state:${input.state.toLowerCase()}/place:${role.placeSlug}/government` ||
            normalizePlaceName(role.placeSlug) !== norm
          ) {
            ambiguousCities.add(jKey);
            continue;
          }
          const list = holdersByOffice.get(ref.slug) ?? [];
          const previous = list.find((item) => item.person.id === person.id);
          if (previous === undefined) {
            list.push({
              ref,
              person,
              startDate: role.startDate,
              endDate: role.endDate,
              heldTermEndedOn: null,
            });
            holdersByOffice.set(ref.slug, list);
          } else if (previous.person !== person) {
            ambiguousCities.add(jKey);
          }
        }
        continue;
      }
      // No current role for this person: retain recently ended mayor roles within the hold window.
      if (badDates) continue;
      const recentlyEnded = person.roles.filter(
        (role) => role.type === 'mayor' && isWithinRoleHold(role, input.today, EXECUTIVE_HOLD_DAYS),
      );
      if (recentlyEnded.length === 0) continue;
      let latestEnd: string | null = null;
      for (const role of recentlyEnded) {
        if (role.endDate !== null && (latestEnd === null || role.endDate > latestEnd)) {
          latestEnd = role.endDate;
        }
      }
      const latestRoles = recentlyEnded.filter((role) => role.endDate === latestEnd);
      const firstHeld = latestRoles[0];
      if (firstHeld === undefined || latestEnd === null) continue;
      const heldAmbiguous = latestRoles.some(
        (other) =>
          other.jurisdictionId !== firstHeld.jurisdictionId ||
          other.startDate !== firstHeld.startDate ||
          other.endDate !== firstHeld.endDate,
      );
      if (heldAmbiguous) continue;
      for (const role of latestRoles) {
        if (role.placeSlug === null) continue;
        const norm = normalizePlaceName(role.placeName ?? role.placeSlug);
        const jKey = cityByNorm.get(norm);
        if (jKey === undefined || jKey === null) continue;
        const ref = mayorRefByJurisdiction.get(jKey);
        if (ref === undefined || ref === null) continue;
        if (
          role.jurisdictionId.toLowerCase() !==
            `ocd-jurisdiction/country:us/state:${input.state.toLowerCase()}/place:${role.placeSlug}/government` ||
          normalizePlaceName(role.placeSlug) !== norm
        ) {
          continue;
        }
        const list = heldByOffice.get(ref.slug) ?? [];
        if (!list.some((item) => item.person.id === person.id)) {
          list.push({
            ref,
            person,
            startDate: role.startDate,
            endDate: role.endDate,
            heldTermEndedOn: latestEnd,
          });
          heldByOffice.set(ref.slug, list);
        }
      }
    }
    for (const [slug, candidates] of heldByOffice) {
      if (holdersByOffice.has(slug)) continue;
      let latestEnd: string | null = null;
      for (const item of candidates) {
        if (
          item.heldTermEndedOn !== null &&
          (latestEnd === null || item.heldTermEndedOn > latestEnd)
        ) {
          latestEnd = item.heldTermEndedOn;
        }
      }
      if (latestEnd !== null) {
        holdersByOffice.set(
          slug,
          candidates.filter((item) => item.heldTermEndedOn === latestEnd),
        );
      }
    }
    counts.municipal_ambiguous += ambiguousCities.size;
    const muniSourceUrl = `${OPENSTATES_PEOPLE_TREE}/${input.state.toLowerCase()}/municipalities`;
    for (const items of holdersByOffice.values()) {
      const ref = items[0]?.ref;
      if (ref === undefined || ambiguousCities.has(ref.jurisdiction_key)) continue;
      if (items.length > ref.seats) {
        counts.municipal_ambiguous += 1;
        continue;
      }
      for (const item of items) {
        const muniQid = item.person.wikidataQid ?? input.statewideWikidata?.get(item.person.id);
        const congressMatch =
          (item.person.bioguideId !== undefined
            ? congressByBioguide.get(item.person.bioguideId)
            : undefined) ?? (muniQid !== undefined ? congressByQid.get(muniQid) : undefined);
        let personKey: string | null = null;
        if (congressMatch !== undefined) {
          if (people.has(congressMatch.personKey)) {
            personKey = congressMatch.personKey;
          } else if (congressMatch.member !== undefined) {
            const congressPerson = personFromCongress(congressMatch.member, input.parties);
            people.set(congressPerson.source_key, congressPerson);
            personKey = congressPerson.source_key;
          }
        }
        if (personKey === null) {
          const personRow = municipalityPerson(item.person, input.parties);
          if (!people.has(personRow.source_key)) {
            people.set(personRow.source_key, personRow);
          }
          personKey = personRow.source_key;
        }
        municipalPersonKeys.set(item.person.id, personKey);
        addCandidateTitles(personKey, titlesOf([...item.person.links, ...item.person.sources]));
        const reviewed =
          input.state === 'NY'
            ? termsForMayor(
                input.nycMayorTerm,
                ref,
                item.person.name,
                item.startDate,
                item.endDate,
                input.today,
              )
            : null;
        const dates = holderDates(
          `${ref.slug}|${personKey}|`,
          {
            since: item.startDate,
            termEnd: item.endDate,
            sourceUrl: muniSourceUrl,
            sinceQuote: `${item.person.id}, start_date ${item.startDate ?? ''}`,
            termEndQuote: `${item.person.id}, end_date ${item.endDate ?? ''}`,
            checkedAt: input.now.toISOString(),
          },
          null,
          input.now,
          reviewed ?? undefined,
        );
        const termEnded =
          item.heldTermEndedOn === null
            ? null
            : {
                date: item.heldTermEndedOn,
                meta: {
                  source_url: muniSourceUrl,
                  quote: `${item.person.id}, end_date ${item.heldTermEndedOn}`,
                  confidence: 'medium' as const,
                  checked_at: input.now.toISOString(),
                },
              };
        const row = officeholder(ref, personKey, dates, termEnded);
        if (!officeholders.has(row.source_key)) {
          officeholders.set(row.source_key, row);
          if (item.heldTermEndedOn !== null) {
            counts.municipal_mayors_held = (counts.municipal_mayors_held ?? 0) + 1;
          }
          if (reviewed) {
            counts.municipal_terms_verified = 1;
            if (dates.conflict !== null) {
              counts.municipal_term_conflicts = 1;
              conflicts.push(dates.conflict);
            }
          }
          const evidence = municipalPartyEvidence(item.person, {
            state: input.state,
            checkedAt: input.now.toISOString(),
            parties: input.parties,
          });
          if (evidence !== null) {
            const prior = partyEvidence.get(personKey) ?? [];
            partyEvidence.set(personKey, [...prior, evidence]);
          }
          counts.municipal_mayors += 1;
        }
      }
    }
  }

  // Stage 6's rosters, with the statewide holders found above (D-315).
  const statewideHolders = new Map<string, { personKey: string; nameKey: string | null }[]>();
  for (const row of officeholders.values()) {
    const person = people.get(row.person_key);
    const list = statewideHolders.get(row.office_key) ?? [];
    list.push({
      personKey: row.person_key,
      nameKey: person === undefined ? null : nameKey(person.first_name, person.last_name),
    });
    statewideHolders.set(row.office_key, list);
  }
  const roster = rosterHolders({
    state: input.state,
    today: input.today,
    holderRows: input.holderRows,
    officeRefs: input.officeRefs,
    statewideHolders,
    photoTerms: input.photoTerms,
  });
  for (const person of roster.people) {
    if (!people.has(person.source_key)) {
      people.set(person.source_key, person);
    }
  }
  for (const row of roster.officeholders) {
    if (!officeholders.has(row.source_key)) {
      officeholders.set(row.source_key, row);
    }
  }
  for (const [name, value] of Object.entries(roster.counts)) {
    counts[name] = (counts[name] ?? 0) + value;
  }

  // The past holders since 2017, after the rosters so that no past row is read as a holder of
  // today's seat.
  if (input.history !== undefined || (input.governorTerms?.length ?? 0) > 0) {
    const pastEnwikiTitles = new Map<string, string>();
    const past = pastHolders(
      input,
      input.history,
      people,
      [...officeholders.values()],
      pastEnwikiTitles,
    );
    for (const [personKey, title] of pastEnwikiTitles) {
      addCandidateTitles(personKey, [title]);
    }
    for (const row of past.officeholders) {
      if (!officeholders.has(row.source_key)) {
        officeholders.set(row.source_key, row);
      }
    }
    for (const [name, value] of Object.entries(past.counts)) {
      counts[name] = (counts[name] ?? 0) + value;
    }
  }

  const aliases = new Map<string, BPersonAlias>();
  for (const alias of roster.aliases) {
    aliases.set(alias.source_key, alias);
  }
  const extraNames = new Map<string, string[]>();
  for (const exec of input.executives) {
    if ((exec.otherNames?.length ?? 0) > 0) {
      extraNames.set(`openstates:${exec.id}`, [...(exec.otherNames ?? [])]);
    }
  }
  for (const legislator of input.history?.legislators ?? []) {
    const key = `openstates:${legislator.id}`;
    if ((legislator.otherNames?.length ?? 0) > 0 && people.has(key) && !extraNames.has(key)) {
      extraNames.set(key, [...(legislator.otherNames ?? [])]);
    }
  }
  for (const gov of input.history?.pastGovernors ?? []) {
    const key = `openstates:${gov.id}`;
    if ((gov.otherNames?.length ?? 0) > 0 && people.has(key) && !extraNames.has(key)) {
      extraNames.set(key, [...(gov.otherNames ?? [])]);
    }
  }
  for (const muni of input.municipalities ?? []) {
    if (muni.otherNames.length > 0) {
      const key = municipalPersonKeys.get(muni.id) ?? `openstates:${muni.id}`;
      extraNames.set(key, [...(extraNames.get(key) ?? []), ...muni.otherNames]);
    }
  }
  for (const person of people.values()) {
    const values = [
      person.name,
      person.first_name !== null && person.last_name !== null
        ? `${person.first_name} ${person.last_name}`
        : null,
      sources.get(person.source_key)?.nickname_alias ?? null,
      ...(sources.get(person.source_key)?.other_names ?? []),
      ...(extraNames.get(person.source_key) ?? []),
    ];
    for (const value of values) {
      const alias = nullIfBlank(value)?.replace(/\s+/g, ' ');
      if (alias === undefined || alias.length > 200 || looksPersonal(alias)) {
        continue;
      }
      const sourceKey = `${person.source_key}|${alias}`;
      if (!aliases.has(sourceKey)) {
        aliases.set(
          sourceKey,
          BPersonAliasSchema.parse({ source_key: sourceKey, person_key: person.source_key, alias }),
        );
      }
    }
  }

  // Open States legislative committees and memberships (`data/<st>/committees/*.yml`).
  const rawCommittees = (input.committees ?? []).filter((c) => c.state === input.state);
  const committeeIds = new Set(rawCommittees.map((c) => c.id));
  const committees: BLegislativeCommittee[] = [];
  const committeeMemberships: BCommitteeMembership[] = [];
  let committeeMembersTotal = 0;
  let committeeMembersSkipped = 0;
  const missingCommitteePeople = new Set<string>();
  for (const committee of rawCommittees) {
    const committeeKey = `openstates:${committee.id}`;
    const parentKey =
      committee.parentId !== null && committeeIds.has(committee.parentId)
        ? `openstates:${committee.parentId}`
        : null;
    committees.push(
      BLegislativeCommitteeSchema.parse({
        source_key: committeeKey,
        state: committee.state,
        chamber: committee.chamber,
        name: committee.name,
        parent_key: parentKey,
        website: committee.website,
        source_url: committee.sourceUrl,
      }),
    );
    for (const member of committee.members) {
      committeeMembersTotal += 1;
      const personKey = `openstates:${member.personId}`;
      if (!people.has(personKey)) {
        committeeMembersSkipped += 1;
        missingCommitteePeople.add(personKey);
        continue;
      }
      committeeMemberships.push(
        BCommitteeMembershipSchema.parse({
          source_key: `${committeeKey}|${personKey}`,
          committee_key: committeeKey,
          person_key: personKey,
          role: member.role,
        }),
      );
    }
  }
  counts.committees = committees.length;
  counts.committee_memberships = committeeMemberships.length;
  counts.committee_members_total = committeeMembersTotal;
  counts.committee_members_skipped = committeeMembersSkipped;
  const committeeUnknownMemberAlarm: CommitteeUnknownMemberAlarm | null =
    committeeMembersTotal > 0 &&
    committeeMembersSkipped * 100 > committeeMembersTotal * COMMITTEE_UNKNOWN_MEMBER_ALARM_PERCENT
      ? {
          state: input.state,
          total: committeeMembersTotal,
          skipped: committeeMembersSkipped,
          skippedPercent:
            Math.round((committeeMembersSkipped * 10_000) / committeeMembersTotal) / 100,
          thresholdPercent: COMMITTEE_UNKNOWN_MEMBER_ALARM_PERCENT,
          missingPersonKeys: [...missingCommitteePeople].sort(byteOrder),
        }
      : null;

  const sortBy = <T extends { source_key: string }>(rows: Iterable<T>): T[] =>
    [...rows].sort((a, b) => byteOrder(a.source_key, b.source_key));
  return {
    people: sortBy(people.values()),
    aliases: sortBy(aliases.values()),
    officeholders: sortBy(officeholders.values()),
    committees: sortBy(committees),
    committeeMemberships: sortBy(committeeMemberships),
    committeeUnknownMemberAlarm,
    candidates: [...candidates]
      .sort(([a], [b]) => byteOrder(a, b))
      .map(([personKey, { bioguide, titles, commonsFiles }]) => ({
        personKey,
        bioguide,
        wikipediaTitles: titles,
        ...(commonsFiles.length > 0 ? { commonsFiles } : {}),
      })),
    counts,
    conflicts: [...conflicts].sort((a, b) => byteOrder(a.row_key, b.row_key)),
    partyEvidence,
  };
}
