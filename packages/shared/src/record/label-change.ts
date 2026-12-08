// The change-log lines: a logged label change and a correction in force. Each side of a change
// travels as its form code and data values, never as a sentence.
import {
  EntityDisplayNameLabelValueSchema,
  EntityLinkLabelValueSchema,
  EntityPlatformLabelValueSchema,
  EntityTopicLinkLabelValueSchema,
  MeasureLabelLabelValueSchema,
} from '../bundle/kinds-common.ts';
import type { LabelChangeReason } from '../schemas/record.ts';
import { line } from './templates.ts';
import type { RenderedLine } from './templates.ts';

export type LabelChangeInput = {
  subjectType:
    | 'measure_label'
    | 'entity_topic_link'
    | 'entity_link'
    | 'entity_platform'
    | 'entity_display_name';
  oldValue: Record<string, unknown> | null;
  newValue: Record<string, unknown> | null;
  reason: LabelChangeReason;
  changedOn: string;
};

/** The rubric's names a measure label or a placement side reads: by issue id, and by family key. */
export type LabelChangeRefs = {
  /** Issue id to the issue's neutral topic name (`issue_topic_name`). */
  topicNames: ReadonlyMap<string, string>;
  /** Family key to its two phrases. */
  families: ReadonlyMap<string, { effectPhrase: string; reversePhrase: string }>;
};

type Side = {
  form: string;
  topic: string | null;
  rubricPhrase: string | null;
  name: string | null;
};

/** The neutral name of a side's issue; RangeError when the refs do not hold it. */
function topicOf(issueId: string, refs: LabelChangeRefs | undefined): string {
  const name = refs?.topicNames.get(issueId);
  if (name === undefined) {
    throw new RangeError('the change names an issue the refs do not hold');
  }
  return name;
}

function measureSide(value: Record<string, unknown>, refs: LabelChangeRefs | undefined): Side {
  const parsed = MeasureLabelLabelValueSchema.safeParse(value);
  if (!parsed.success) {
    throw new RangeError('not a measure label value');
  }
  const label = parsed.data;
  const topic = topicOf(label.issue_id, refs);
  if (label.status === 'withdrawn') {
    return { form: 'withdrawn', topic, rubricPhrase: null, name: null };
  }
  if (label.clean === 'mixed') {
    return { form: 'mixed', topic, rubricPhrase: null, name: null };
  }
  if (label.yes_means !== null && label.family !== null) {
    const family = refs?.families.get(label.family);
    if (family === undefined) {
      throw new RangeError('the change names a family the refs do not hold');
    }
    const rubricPhrase =
      label.yes_means === 'advances' ? family.effectPhrase : family.reversePhrase;
    return { form: 'directed', topic, rubricPhrase, name: null };
  }
  return { form: 'tagged', topic, rubricPhrase: null, name: null };
}

function sideOf(
  subjectType: LabelChangeInput['subjectType'],
  value: Record<string, unknown> | null,
  refs: LabelChangeRefs | undefined,
): Side {
  if (value === null) {
    return { form: 'none', topic: null, rubricPhrase: null, name: null };
  }
  switch (subjectType) {
    case 'measure_label':
      return measureSide(value, refs);
    case 'entity_topic_link': {
      const parsed = EntityTopicLinkLabelValueSchema.safeParse(value);
      if (!parsed.success) {
        throw new RangeError('not a topic placement value');
      }
      return {
        form: parsed.data.status === 'listed' ? 'listed' : 'notListed',
        topic: topicOf(parsed.data.issue_id, refs),
        rubricPhrase: null,
        name: null,
      };
    }
    case 'entity_link': {
      const parsed = EntityLinkLabelValueSchema.safeParse(value);
      if (!parsed.success) {
        throw new RangeError('not an entity link label value');
      }
      return {
        form: parsed.data.shown ? 'shown' : 'hidden',
        topic: null,
        rubricPhrase: null,
        name: null,
      };
    }
    case 'entity_platform': {
      const parsed = EntityPlatformLabelValueSchema.safeParse(value);
      if (!parsed.success) {
        throw new RangeError('not an entity platform label value');
      }
      return {
        form: parsed.data.is_platform ? 'platform' : 'notPlatform',
        topic: null,
        rubricPhrase: null,
        name: null,
      };
    }
    case 'entity_display_name': {
      const parsed = EntityDisplayNameLabelValueSchema.safeParse(value);
      if (!parsed.success) {
        throw new RangeError('not a display name label value');
      }
      return {
        form: 'displayName',
        topic: null,
        rubricPhrase: null,
        name: parsed.data.display_name,
      };
    }
  }
}

/**
 * `record.label_changed` with the form code, topic, rubric phrase and name of each side. A measure
 * label or placement side needs `refs`; a side whose issue or family they do not hold throws
 * RangeError (a bundle that broke its gate).
 */
export function labelChangeLine(c: LabelChangeInput, refs?: LabelChangeRefs): RenderedLine {
  const before = sideOf(c.subjectType, c.oldValue, refs);
  const after = sideOf(c.subjectType, c.newValue, refs);
  return line('record.label_changed', {
    date: c.changedOn,
    reason: c.reason,
    oldForm: before.form,
    oldTopic: before.topic,
    oldRubricPhrase: before.rubricPhrase,
    oldName: before.name,
    newForm: after.form,
    newTopic: after.topic,
    newRubricPhrase: after.rubricPhrase,
    newName: after.name,
  });
}

/** `record.correction_in_force` dated the day the correction was made. */
export function correctionInForceLine(createdOn: string): RenderedLine {
  return line('record.correction_in_force', { date: createdOn });
}
