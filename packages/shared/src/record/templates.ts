// The record template ids L-record-lines returns, and the line type (D-578).

export const RECORD_TEMPLATE_IDS = [
  'record.direction_line',
  'record.all_for',
  'record.all_against',
  'record.fast_track_note',
  'record.body_line',
  'record.side_line',
  'record.side_rule',
  'record.category_for',
  'record.category_against',
  'record.too_few',
  'record.one_or_two',
  'record.listed_only',
  'record.absences',
  'record.composition',
  'record.composition_procedural',
  'record.yes_stopped_measure',
  'record.procedural_vote',
  'record.effect',
  'record.sponsored',
] as const;
export type RecordTemplateId = (typeof RECORD_TEMPLATE_IDS)[number];

/** A line a person reads: a template id and the values it needs. No sentence leaves the logic. */
export type RenderedLine = {
  readonly template: RecordTemplateId;
  readonly values: Readonly<Record<string, string | number | boolean | null>>;
};
