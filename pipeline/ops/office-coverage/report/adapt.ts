// Bundle rows as the catalog's evaluators read them: the office, election, track, form, report,
// holder and candidacy values in their projection shape, each proof through the shared field-meta
// mapper at the report's as-of instant. Pure. Headline fields the evaluators do not read stay null.
import {
  fieldFamily,
  fieldMetaEntries,
  listDayOf,
  nameProofOf,
  subjectFilingKey,
  toFieldMeta,
} from '@citizenrun/shared';
import type {
  BCampaignLink,
  BElection,
  BFiling,
  BFilingTrack,
  BFinanceReportDeadline,
  BForm,
  BOffice,
  BOfficeholder,
  CandidacyView,
  Confidence,
  ElectionView,
  FieldMeta,
  FilingTrack,
  FinanceReportView,
  OfficeDetail,
  PartyLabel,
  RunPlanTemplate,
  TrackKind,
} from '@citizenrun/shared';
import type { RouteExtras, RouteOffice } from '../catalog/index.ts';
import type { Window } from './schema.ts';

/** The read's clock and whether a filing window of the state is open, for each proof's past-target mark. */
export type ProofContext = { readonly now: Date; readonly windowOpen: boolean };

/** The run-plan template in force for a state, office type and track on a day; null when the state has none. */
export type TemplateLookup = (
  state: string,
  officeTypeId: string,
  track: TrackKind | null,
  on: string,
) => RunPlanTemplate | null;

export function routeOffice(row: BOffice, proof: ProofContext): RouteOffice {
  const { entries } = fieldMetaEntries(
    row.field_meta,
    [['whereToFile', 'where_to_file', row.where_to_file]] as const,
    { table: 'offices', now: proof.now, windowOpen: proof.windowOpen },
  );
  return {
    seats: row.seats,
    placeholder: row.placeholder,
    eligibility:
      row.eligibility === null
        ? null
        : row.eligibility.map((item) => ({
            kind: item.kind,
            value: item.value,
            quote: item.quote,
            sourceUrl: item.source_url,
            confidence: item.confidence,
          })),
    whereToFile: row.where_to_file,
    fieldMeta: entries,
  };
}

export function wireTrack(
  row: BFilingTrack,
  timezone: string | null,
  proof: ProofContext,
): FilingTrack {
  const { entries } = fieldMetaEntries(
    row.field_meta,
    [
      ['opensOn', 'opens_on', row.opens_on],
      ['closesOn', 'closes_on', row.closes_on],
      ['closesTime', 'closes_time', row.closes_time],
      ['petitionOpens', 'petition_opens', row.petition_opens],
      ['petitionDue', 'petition_due', row.petition_due],
      ['feeCents', 'fee_cents', row.fee_cents],
      ['signatures', 'signatures', row.signatures],
      ['whereToFile', 'where_to_file', row.where_to_file],
    ] as const,
    { table: 'filing_tracks', now: proof.now, windowOpen: proof.windowOpen },
  );
  return {
    id: row.source_key,
    track: row.track,
    opensOn: row.opens_on,
    openingBasis: row.opening_basis ?? null,
    closesOn: row.closes_on,
    closesTime: row.closes_time,
    timezone,
    petitionOpens: row.petition_opens,
    petitionDue: row.petition_due,
    feeCents: row.fee_cents,
    signatures: row.signatures,
    whereToFile: row.where_to_file,
    basis: row.basis,
    sourceUrl: row.source_url,
    quote: row.quote,
    ruleCitation: row.rule_citation,
    confidence: row.confidence,
    checkedAt: row.checked_at,
    fieldMeta: entries,
  };
}

const FILING_STATUS: Readonly<Record<Window, ElectionView['filingStatus']>> = {
  open: 'open',
  upcoming: 'not_open_yet',
  closed: 'closed',
  unannounced: 'dates_not_known',
};

/** When the routes of an election can be filed, from its newcomer tracks' dates on the as-of day. */
export function windowOf(tracks: readonly BFilingTrack[], today: string): Window {
  const open = tracks.filter((track) => track.track !== 'incumbent');
  const closing = open.filter((track) => track.closes_on !== null || track.petition_due !== null);
  if (closing.length === 0) {
    return 'unannounced';
  }
  const closesOf = (track: BFilingTrack): string =>
    [track.closes_on, track.petition_due]
      .filter((day): day is string => day !== null)
      .sort()
      .at(-1) ?? '';
  if (
    closing.some(
      (track) => (track.opens_on === null || track.opens_on <= today) && closesOf(track) >= today,
    )
  ) {
    return 'open';
  }
  if (closing.every((track) => closesOf(track) < today)) {
    return 'closed';
  }
  return 'upcoming';
}

export function wireElection(
  row: BElection,
  tracks: readonly FilingTrack[],
  window: Window,
  proof: ProofContext,
): ElectionView {
  const dateMeta = row.field_meta.election_date;
  const electionDateMeta: FieldMeta | null =
    dateMeta === undefined
      ? null
      : toFieldMeta(dateMeta, {
          family: fieldFamily('elections', 'election_date'),
          now: proof.now,
          windowOpen: proof.windowOpen,
        });
  return {
    id: row.source_key,
    officeId: row.office_key,
    electionDate: row.election_date,
    electionDateMeta,
    kind: row.kind,
    party: row.party,
    turnoutClass: row.turnout_class,
    filingOpens: null,
    filingDeadline: null,
    petitionDue: null,
    deadlineBasis: null,
    deadlineConflict:
      row.deadline_conflict === null
        ? null
        : row.deadline_conflict.map((conflict) => ({
            track: conflict.track,
            field: conflict.field,
            computed: {
              value: conflict.computed.value,
              ruleCitation: conflict.computed.rule_citation,
            },
            scraped: {
              value: conflict.scraped.value,
              sourceUrl: conflict.scraped.source_url,
              quote: conflict.scraped.quote,
              checkedAt: conflict.scraped.checked_at,
            },
          })),
    filingStatus: FILING_STATUS[window],
    tracks: [...tracks],
    candidatesCount: 0,
  };
}

/** The ballot line a route's forms must match (L-ballot-line); null matches only forms for every line. */
export function ballotLineOf(track: TrackKind, party: string | null): string | null {
  switch (track) {
    case 'party_primary':
      return party === null ? null : `party:${party}`;
    case 'independent':
      return 'independent';
    case 'write_in':
      return 'write_in';
    case 'nonpartisan':
    case 'incumbent':
      return null;
  }
}

/** The forms of an office's state that fit its type and jurisdiction; null when the edition has no forms file. */
export function officeForms(forms: readonly BForm[] | null, office: BOffice): RouteExtras['forms'] {
  if (forms === null) {
    return null;
  }
  return forms
    .filter(
      (form) =>
        (form.office_type_id === null || form.office_type_id === office.office_type_id) &&
        (form.jurisdiction_key === null || form.jurisdiction_key === office.jurisdiction_key),
    )
    .map((form) => ({
      kind: form.kind,
      sourceUrl: form.source_url,
      ballotLine: form.ballot_line,
      status: form.status,
    }));
}

/** The stored proof's confidence of the due date, else the calendar rule: agrees high, none medium, a conflict low. */
function reportConfidence(row: BFinanceReportDeadline): Confidence {
  const stored = row.field_meta.due_on?.confidence;
  if (stored !== undefined) {
    return stored;
  }
  return row.calendar_agrees === true ? 'high' : row.calendar_agrees === null ? 'medium' : 'low';
}

/** The reports due for one election of an office of `level`; null when the edition has no reports file. */
export function electionReports(
  reports: readonly BFinanceReportDeadline[] | null,
  office: BOffice,
  level: string,
  election: BElection,
): FinanceReportView[] | null {
  if (reports === null) {
    return null;
  }
  return reports
    .filter(
      (row) =>
        row.level === level &&
        (row.office_type_ids === null || row.office_type_ids.includes(office.office_type_id)) &&
        row.election_date === election.election_date &&
        row.election_kind === election.kind,
    )
    .map((row) => ({
      name: row.name,
      dueOn: row.due_on,
      periodStart: row.period_start,
      periodEnd: row.period_end,
      filedWith: row.filed_with,
      agencyName: row.agency_name,
      citation: row.citation,
      sourceUrl: row.source_url,
      quote: row.quote,
      calendarSourceUrl: row.calendar_source_url,
      calendarAgrees: row.calendar_agrees,
      checkedAt: row.checked_at,
      confidence: reportConfidence(row),
    }));
}

/** A template's steps as a plan carries them; null when the state has no template of its own. */
export function templateSteps(template: RunPlanTemplate | null): RouteExtras['steps'] {
  if (template === null) {
    return null;
  }
  return template.steps.map((step) => ({
    id: step.id,
    formKinds: [...step.formKinds],
    note:
      step.note === null
        ? null
        : {
            quote: step.note.quote,
            sourceUrl: step.note.sourceUrl,
            ruleCitation: step.note.ruleCitation,
          },
  }));
}

type Holder = OfficeDetail['officeholders'][number];

const UNKNOWN_PARTY: PartyLabel = {
  kind: 'unknown',
  key: null,
  name: null,
  lines: [],
  sourceUrl: null,
  asOf: null,
  stale: false,
  conflict: false,
};

/** A stand-in for a person's name: the evaluator asks only whether one is on file, so no name is held. */
const NAME_ON_FILE = 'on file';

/**
 * A holder as the tenure evaluator reads it. `named` says whether the person has a name in the
 * edition; where the name was read comes with it, and is null with no entry of its own. The record
 * and funding pointers are the API's, behind gates the pipeline cannot see, so they stay null and
 * their cells read unmeasured.
 */
export function wireHolder(row: BOfficeholder, named: boolean, proof: ProofContext): Holder {
  const { entries } = fieldMetaEntries(
    row.field_meta,
    [
      ['since', 'since', row.since],
      ['termEnd', 'term_end', row.term_end],
      ['termEndedOn', 'term_ended_on', row.term_ended_on],
    ] as const,
    { table: 'officeholders', now: proof.now, windowOpen: proof.windowOpen },
  );
  const { name } = fieldMetaEntries(
    row.field_meta,
    [['name', 'person', named ? NAME_ON_FILE : null]] as const,
    { table: 'officeholders', now: proof.now },
  ).entries;
  return {
    person: {
      id: row.person_key,
      slug: '',
      name: named ? NAME_ON_FILE : '',
      party: null,
      partyLabel: UNKNOWN_PARTY,
      photo: null,
      photoCredit: null,
      claimed: false,
      rosterOnly: false,
      retiredAt: null,
      viewer: { following: false },
    },
    partyLabel: UNKNOWN_PARTY,
    seatLabel: null,
    roles: [],
    since: row.since,
    until: null,
    termEnd: row.term_end,
    termEndedOn: row.term_ended_on ?? null,
    fieldMeta: entries,
    nameProof: name === undefined ? null : nameProofOf(name, listDayOf(row.field_meta.person)),
    seatUpNext: null,
    termLimited: null,
    notRunning: null,
    leaving: null,
    cashOnHandCents: null,
    cashAsOf: null,
    cashSourceUrl: null,
    recordPointer: null,
    fundingPointer: null,
    positions: null,
    trackRecord: {
      votes: { status: 'not_known', bodies: [] },
      funding: { status: 'not_known', period: null },
    },
  };
}

/** A filing as the candidacy evaluator reads it, with the campaign links its filing subject carries. */
export function wireCandidacy(
  row: BFiling,
  links: readonly BCampaignLink[],
): Pick<CandidacyView, 'status' | 'sourceUrl' | 'campaignLinks'> {
  return {
    status: row.raw.status,
    sourceUrl: row.raw.source_url,
    campaignLinks: links.map((link) => ({
      kind: link.kind,
      url: link.url,
      sourceKind: link.source_kind,
      sourceUrl: link.source_url,
      reachable: link.reachable,
      checkedAt: link.checked_at,
    })),
  };
}

/** The campaign links of each filing subject, by filing key. */
export function linksByFiling(links: readonly BCampaignLink[]): Map<string, BCampaignLink[]> {
  const out = new Map<string, BCampaignLink[]>();
  for (const link of links) {
    const filing = subjectFilingKey(link.subject_key);
    if (filing === null) {
      continue;
    }
    const list = out.get(filing) ?? [];
    list.push(link);
    out.set(filing, list);
  }
  return out;
}
