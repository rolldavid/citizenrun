// The change-log lines: a logged label change and a correction in force. Each side of a change
// travels as its form code and data values, never as a sentence.
import {
  EntityDisplayNameLabelValueSchema,
  EntityLinkLabelValueSchema,
  EntityPlatformLabelValueSchema,
} from '../bundle/kinds-common.ts';
import type { LabelChangeReason } from '../schemas/record.ts';
import { line } from './templates.ts';
import type { RenderedLine } from './templates.ts';

export type LabelChangeInput = {
  subjectType: 'entity_link' | 'entity_platform' | 'entity_display_name';
  oldValue: Record<string, unknown> | null;
  newValue: Record<string, unknown> | null;
  reason: LabelChangeReason;
  changedOn: string;
};

type Side = { form: string; name: string | null };

function sideOf(
  subjectType: LabelChangeInput['subjectType'],
  value: Record<string, unknown> | null,
): Side {
  if (value === null) {
    return { form: 'none', name: null };
  }
  switch (subjectType) {
    case 'entity_link': {
      const parsed = EntityLinkLabelValueSchema.safeParse(value);
      if (!parsed.success) {
        throw new RangeError('not an entity link label value');
      }
      return { form: parsed.data.shown ? 'shown' : 'hidden', name: null };
    }
    case 'entity_platform': {
      const parsed = EntityPlatformLabelValueSchema.safeParse(value);
      if (!parsed.success) {
        throw new RangeError('not an entity platform label value');
      }
      return { form: parsed.data.is_platform ? 'platform' : 'notPlatform', name: null };
    }
    case 'entity_display_name': {
      const parsed = EntityDisplayNameLabelValueSchema.safeParse(value);
      if (!parsed.success) {
        throw new RangeError('not a display name label value');
      }
      return { form: 'displayName', name: parsed.data.display_name };
    }
  }
}

/** `record.label_changed` with the form code and name of each side. */
export function labelChangeLine(c: LabelChangeInput): RenderedLine {
  const before = sideOf(c.subjectType, c.oldValue);
  const after = sideOf(c.subjectType, c.newValue);
  return line('record.label_changed', {
    date: c.changedOn,
    reason: c.reason,
    oldForm: before.form,
    oldTopic: null,
    oldRubricPhrase: null,
    oldName: before.name,
    newForm: after.form,
    newTopic: null,
    newRubricPhrase: null,
    newName: after.name,
  });
}

/** `record.correction_in_force` dated the day the correction was made. */
export function correctionInForceLine(createdOn: string): RenderedLine {
  return line('record.correction_in_force', { date: createdOn });
}
