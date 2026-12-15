// What each question needs, kept apart by dimension: the full path to file one route, then the
// holder, the record, funding and support. Each requirement names the catalog leaves that evidence
// it, the policy those leaves must meet, when it applies and what it depends on.
import type { Applicability, CoverageDimension, EvidencePolicy, KeyGrain } from './entries.ts';

/** One way to satisfy a requirement: every leaf present and usable. */
export type Alternative = {
  readonly id: string;
  readonly leaves: readonly string[];
};

/** One requirement of one dimension. */
export type Requirement = {
  readonly id: string;
  readonly dimension: CoverageDimension;
  readonly grain: KeyGrain;
  /** Satisfied by any one alternative; alternatives are mutually exclusive ways, counted once. */
  readonly alternatives: readonly Alternative[];
  /** Leaves read when a source states them (a closing hour), never required. */
  readonly whereStated: readonly string[];
  readonly evidence: EvidencePolicy;
  readonly applies: Applicability;
  readonly dependsOn: readonly string[];
  /** Part of a fully supported route. A post-filing obligation is tracked but not counted. */
  readonly countsTowardRoute: boolean;
};

function requirement(
  id: string,
  dimension: CoverageDimension,
  grain: KeyGrain,
  alternatives: readonly Alternative[],
  options: Partial<
    Pick<Requirement, 'whereStated' | 'evidence' | 'applies' | 'dependsOn' | 'countsTowardRoute'>
  > = {},
): Requirement {
  return {
    id,
    dimension,
    grain,
    alternatives,
    whereStated: options.whereStated ?? [],
    evidence: options.evidence ?? 'official_source',
    applies: options.applies ?? 'always',
    dependsOn: options.dependsOn ?? [],
    countsTowardRoute: options.countsTowardRoute ?? dimension === 'run',
  };
}

function only(...leaves: string[]): Alternative[] {
  return [{ id: 'only', leaves }];
}

/** The requirements of every dimension, in evaluation order. */
export const REQUIREMENTS: readonly Requirement[] = Object.freeze([
  // The path to file one route: the right seat, election and track, the qualifications, the
  // authority, every date, the fee or petition, a way to obtain the documents and the steps first.
  requirement(
    'run.seat',
    'run',
    'office',
    only('OfficeSummary#seats', 'OfficeSummary#placeholder'),
    {
      evidence: 'derived_from_inputs',
    },
  ),
  requirement(
    'run.election',
    'run',
    'election',
    only('ElectionView#electionDate', 'ElectionView#kind', 'ElectionView#electionDateMeta'),
    {
      evidence: 'official_or_rule',
      dependsOn: ['run.seat'],
    },
  ),
  requirement(
    'run.track',
    'run',
    'route',
    only('FilingTrack#track', 'FilingTrack#sourceUrl', 'FilingTrack#ruleCitation'),
    {
      evidence: 'official_or_rule',
      applies: 'has_track',
      dependsOn: ['run.election'],
    },
  ),
  requirement(
    'run.qualifications',
    'run',
    'office',
    only(
      'OfficeDetail#eligibility[].kind',
      'OfficeDetail#eligibility[].value',
      'OfficeDetail#eligibility[].sourceUrl',
    ),
    {
      dependsOn: ['run.seat'],
    },
  ),
  requirement(
    'run.authority',
    'run',
    'route',
    [
      { id: 'track', leaves: ['FilingTrack#whereToFile', 'FilingTrack#fieldMeta.whereToFile'] },
      { id: 'office', leaves: ['OfficeDetail#whereToFile', 'OfficeDetail#fieldMeta.whereToFile'] },
    ],
    { dependsOn: ['run.track'] },
  ),
  requirement(
    'run.dates',
    'run',
    'route',
    only(
      'FilingTrack#opensOn',
      'FilingTrack#closesOn',
      'FilingTrack#fieldMeta.opensOn',
      'FilingTrack#fieldMeta.closesOn',
    ),
    {
      whereStated: ['FilingTrack#closesTime', 'FilingTrack#timezone'],
      evidence: 'official_or_rule',
      dependsOn: ['run.track'],
    },
  ),
  requirement(
    'run.cost',
    'run',
    'route',
    [
      { id: 'fee', leaves: ['FilingTrack#feeCents', 'FilingTrack#fieldMeta.feeCents'] },
      {
        id: 'petition',
        leaves: [
          'FilingTrack#signatures',
          'FilingTrack#petitionDue',
          'FilingTrack#fieldMeta.signatures',
          'FilingTrack#fieldMeta.petitionDue',
        ],
      },
    ],
    {
      whereStated: ['FilingTrack#petitionOpens'],
      evidence: 'official_or_rule',
      dependsOn: ['run.track'],
    },
  ),
  requirement(
    'run.documents',
    'run',
    'route',
    [
      { id: 'form', leaves: ['FormView#kind', 'FormView#sourceUrl', 'FormView#ballotLine'] },
      { id: 'portal', leaves: ['FilingTrack#method', 'FilingTrack#whereToFile'] },
    ],
    { dependsOn: ['run.authority'] },
  ),
  requirement(
    'run.pre_filing',
    'run',
    'route',
    only('RunPlanStep#id', 'RunPlanStep#formKinds[]', 'RunPlanStep#note.sourceUrl'),
    {
      evidence: 'official_or_rule',
      dependsOn: ['run.track'],
    },
  ),
  requirement(
    'run.post_filing',
    'run',
    'filing_period',
    only('FinanceReportView#dueOn', 'FinanceReportView#citation', 'FinanceReportView#sourceUrl'),
    {
      applies: 'post_filing',
      dependsOn: ['run.track'],
      countsTowardRoute: false,
    },
  ),

  // Who holds the seat, and since when.
  // The holder's own proof stops at the bundle; the wire carries the proof of the dates only.
  requirement('holder.occupant', 'holder', 'tenure', only('PersonSummary#name'), {
    evidence: 'none',
    applies: 'has_holder',
  }),
  requirement(
    'holder.term',
    'holder',
    'tenure',
    only(
      'OfficeDetail#officeholders[].since',
      'OfficeDetail#officeholders[].fieldMeta.since',
      'OfficeDetail#officeholders[].termEnd',
      'OfficeDetail#officeholders[].fieldMeta.termEnd',
    ),
    { applies: 'has_holder', dependsOn: ['holder.occupant'] },
  ),

  // The record and funding pointers of a confirmed tenure, each behind its own coverage gate.
  requirement(
    'record.pointer',
    'record',
    'tenure',
    only('OfficeDetail#officeholders[].recordPointer.countedVotes'),
    {
      applies: 'record_shown',
      dependsOn: ['holder.occupant'],
    },
  ),
  requirement(
    'funding.pointer',
    'funding',
    'tenure',
    only('OfficeDetail#officeholders[].fundingPointer.cycle'),
    {
      applies: 'funding_shown',
      dependsOn: ['holder.occupant'],
    },
  ),

  // A confirmed candidate, and one verified, current, permitted public campaign action.
  requirement(
    'support.candidacy',
    'support',
    'candidacy',
    only('CandidacyView#status', 'CandidacyView#sourceUrl'),
  ),
  requirement(
    'support.action',
    'support',
    'candidacy',
    only('CampaignLinkView#kind', 'CampaignLinkView#url', 'CampaignLinkView#reachable'),
    {
      applies: 'candidate_tools_on',
      dependsOn: ['support.candidacy'],
    },
  ),
]);
