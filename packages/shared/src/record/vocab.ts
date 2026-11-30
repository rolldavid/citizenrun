// The record vocabularies the pure logic uses, defined once (L-claim-rule, L-record-lines).

export const ROLL_CALL_KINDS = [
  'passage',
  'fast_track',
  'killing',
  'special_rule',
  'procedure',
  'amendment',
  'nomination',
  'committee',
  'unknown',
] as const;
export type RollCallKind = (typeof ROLL_CALL_KINDS)[number];

export const YES_RELATIONS = ['for_measure', 'stopped_measure', 'none'] as const;
export type YesRelation = (typeof YES_RELATIONS)[number];

export const CONTESTS = ['contested', 'lopsided', 'unanimous'] as const;
export type Contest = (typeof CONTESTS)[number];

export const ROLL_CALL_NOT_COUNTED_REASONS = [
  'motion_kind',
  'not_deciding',
  'two_deciding_kinds',
  'not_contested',
  'no_version',
  'text_changed',
] as const;
export type RollCallNotCountedReason = (typeof ROLL_CALL_NOT_COUNTED_REASONS)[number];

export const NOT_COUNTED_REASONS = [
  ...ROLL_CALL_NOT_COUNTED_REASONS,
  'non_binding',
  'no_direction',
  'mixed',
  'partial_text',
  'not_audited',
] as const;
export type NotCountedReason = (typeof NOT_COUNTED_REASONS)[number];

export const MEMBER_VOTE_OPTIONS = [
  'yes',
  'no',
  'present',
  'abstain',
  'absent',
  'excused',
  'not_voting',
] as const;
export type MemberVoteOption = (typeof MEMBER_VOTE_OPTIONS)[number];

export const TEXT_BASES = ['whole', 'abstract', 'capped', 'title'] as const;
export type TextBasis = (typeof TEXT_BASES)[number];

export const YES_MEANS = ['advances', 'reverses'] as const;
export type YesMeans = (typeof YES_MEANS)[number];

export const LABEL_STATUSES = ['tagged', 'audited', 'withdrawn'] as const;
export type LabelStatus = (typeof LABEL_STATUSES)[number];

export const CLAIM_KINDS = ['votes', 'prior_office_votes', 'sponsorship'] as const;
export type ClaimKind = (typeof CLAIM_KINDS)[number];

export const CLAIM_CATEGORIES = ['mostly_for', 'mostly_against'] as const;
export type ClaimCategory = (typeof CLAIM_CATEGORIES)[number];

export const FAST_TRACK_STATUTES = ['aeca_36b', 'war_powers', 'nea', 'cra'] as const;
export type FastTrackStatute = (typeof FAST_TRACK_STATUTES)[number];

export const MEASURE_TYPES = [
  'bill',
  'joint_resolution',
  'concurrent_resolution',
  'resolution',
  'local_matter',
  'other',
] as const;
export type MeasureType = (typeof MEASURE_TYPES)[number];
