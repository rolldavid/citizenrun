// PIPE-dispute-loop steps 4 and 5 for the record targets: one report resolution per checked report,
// and one override resolution per active override, `repository` only when the correction file the
// target type names carries it (PC12B-07; D-414 plan choice 6).
import { BOverrideResolutionSchema, BRecordReportResolutionSchema } from '@citizenrun/shared/kinds';
import { parseMeasureLabelKey } from '@citizenrun/shared/record';
import type { RecordCheckResult } from './records-check.ts';
import { splitTopicKey } from './topics-check.ts';
import type { TopicDisputeInput } from './topics-check.ts';
import type {
  MemberVoteRow,
  OverrideExportRow,
  OverrideResolutionRow,
  RecordCorrectionFiles,
  ReportExportRow,
  ReportResolutionRow,
} from './records-types.ts';

/**
 * A report's resolution: `fixed` only for a `member_vote` whose check is `source_differs` and
 * whose final row in this build carries the official option; `not_supported` otherwise. The
 * official value is carried only for a `member_vote`.
 */
export function recordReportResolution(
  check: RecordCheckResult,
  report: ReportExportRow,
  finalVotes: ReadonlyMap<string, MemberVoteRow>,
): ReportResolutionRow {
  const official = report.target_type === 'member_vote' ? check.officialValue : null;
  const fixed =
    report.target_type === 'member_vote' &&
    check.sourceCheck === 'source_differs' &&
    official !== null &&
    finalVotes.get(report.target_key)?.option === official.option;
  return BRecordReportResolutionSchema.parse({
    source_key: report.report_id,
    report_id: report.report_id,
    target_key: report.target_key,
    source_check: check.sourceCheck,
    official_value: official,
    result: fixed ? 'fixed' : 'not_supported',
    checked_at: check.checkedAt,
  });
}

/** True when a label key's version is a version of `measureKey`. */
function labelOfMeasure(labelKey: string, measureKey: string): boolean {
  return parseMeasureLabelKey(labelKey)?.versionKey.startsWith(`${measureKey}@`) === true;
}

/**
 * `repository` when the file the target type names holds an entry dated on or after the
 * override's creation (UTC date): `measure_label` in label-overrides.yaml (the override's id, or a
 * label of the measure), `member_vote` and `person_quote` in corrections.yaml (the target key, or
 * the override's id); otherwise `bucket`. Null for a target with no record override (a claim has
 * none, nor a committee seat or an executive act yet; the money and topic targets are the money
 * bundle's).
 */
export function recordOverrideResolution(
  override: OverrideExportRow,
  files: RecordCorrectionFiles,
): OverrideResolutionRow | null {
  const since = override.created_at.slice(0, 10);
  const target = override.target_key;
  let repository: boolean;
  switch (override.target_type) {
    case 'measure_label':
      repository = files.labelOverrides.some(
        (entry) =>
          entry.decided_on >= since &&
          (entry.override_id === override.override_id || labelOfMeasure(entry.label, target)),
      );
      break;
    case 'member_vote':
    case 'person_quote':
    case 'person_document':
      repository = files.corrections.some(
        (entry) =>
          entry.target === override.target_type &&
          entry.decided_on >= since &&
          (entry.key === target || entry.override_id === override.override_id),
      );
      break;
    case 'claim':
    case 'money_row':
    case 'topic_line':
    case 'funding_none':
    case 'entity_topic_link':
    case 'entity_link':
    case 'entity_platform':
    case 'finance_link':
    case 'committee_assignment':
    case 'executive_action':
      return null;
  }
  return BOverrideResolutionSchema.parse({
    source_key: override.override_id,
    override_id: override.override_id,
    target_type: override.target_type,
    target_key: target,
    source: repository ? 'repository' : 'bucket',
  });
}

/**
 * A topic override's resolution: an `entity_topic_link` is `repository` when
 * `topics/<issue id>.yaml` holds a decision for the entity dated on or after the override's
 * creation; a `topic_line` when every committee the line names has one; otherwise `bucket`. Null
 * for any other target.
 */
export function topicOverrideResolution(
  override: OverrideExportRow,
  t: TopicDisputeInput,
): OverrideResolutionRow | null {
  if (override.target_type !== 'entity_topic_link' && override.target_type !== 'topic_line') {
    return null;
  }
  const since = override.created_at.slice(0, 10);
  const decided = (entityKey: string, issueId: string): boolean =>
    t.topicsFiles
      .get(issueId)
      ?.decisions.some((d) => d.entity === entityKey && d.decided_on >= since) === true;
  const parts = splitTopicKey(override.target_key);
  let repository = false;
  if (parts !== null && override.target_type === 'entity_topic_link') {
    repository = decided(parts.head, parts.issueId);
  } else if (parts !== null) {
    const committees = t.lineCommittees(parts.head, parts.issueId);
    repository =
      committees.length > 0 && committees.every((entity) => decided(entity, parts.issueId));
  }
  return BOverrideResolutionSchema.parse({
    source_key: override.override_id,
    override_id: override.override_id,
    target_type: override.target_type,
    target_key: override.target_key,
    source: repository ? 'repository' : 'bucket',
  });
}
