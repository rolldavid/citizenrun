// The two forms of an override's value: the wire form of the API and the stored snake case of
// `record_overrides.value`.
import type { z } from 'zod';
import { OverrideValueRowSchema } from '../bundle/kinds-common.ts';
import { OverrideValueSchema } from '../schemas/record.ts';
import type { OverrideValue } from '../schemas/record.ts';

type StoredValue = z.infer<typeof OverrideValueRowSchema>;

function toStored(value: OverrideValue): Record<string, unknown> {
  if (value.targetType === 'money_row' && value.action === 'set') {
    return {
      target_type: value.targetType,
      action: value.action,
      amount_net_cents: value.amountNetCents,
      count: value.count,
    };
  }
  if (value.targetType === 'measure_label' && value.action === 'set') {
    return {
      target_type: value.targetType,
      action: value.action,
      yes_means: value.yesMeans,
      family_id: value.familyId,
      clean: value.clean,
    };
  }
  if (value.targetType === 'member_vote' && value.action === 'set') {
    return { target_type: value.targetType, action: value.action, option: value.option };
  }
  return { target_type: value.targetType, action: value.action };
}

function fromStored(value: StoredValue): Record<string, unknown> {
  if (value.target_type === 'money_row' && value.action === 'set') {
    return {
      targetType: value.target_type,
      action: value.action,
      amountNetCents: value.amount_net_cents,
      count: value.count,
    };
  }
  if (value.target_type === 'measure_label' && value.action === 'set') {
    return {
      targetType: value.target_type,
      action: value.action,
      yesMeans: value.yes_means,
      familyId: value.family_id,
      clean: value.clean,
    };
  }
  if (value.target_type === 'member_vote' && value.action === 'set') {
    return { targetType: value.target_type, action: value.action, option: value.option };
  }
  return { targetType: value.target_type, action: value.action };
}

/** The stored form of a wire value; RangeError for a value outside the union. */
export function overrideValueToStored(v: OverrideValue): Record<string, unknown> {
  const wire = OverrideValueSchema.safeParse(v);
  if (!wire.success) {
    throw new RangeError('not an override value');
  }
  const stored = toStored(wire.data);
  if (!OverrideValueRowSchema.safeParse(stored).success) {
    throw new RangeError('the value has no stored form');
  }
  return stored;
}

/** The wire form of a stored value; RangeError for a value outside the union. */
export function overrideValueFromStored(stored: unknown): OverrideValue {
  const row = OverrideValueRowSchema.safeParse(stored);
  if (!row.success) {
    throw new RangeError('not a stored override value');
  }
  const wire = fromStored(row.data);
  const parsed = OverrideValueSchema.safeParse(wire);
  if (!parsed.success) {
    throw new RangeError('the stored value has no wire form');
  }
  return parsed.data;
}
