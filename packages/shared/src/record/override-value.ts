// The two forms of an override's value: the wire form of the API and the stored snake case of
// `record_overrides.value`.
import { OverrideValueRowSchema } from '../bundle/kinds-common.ts';
import { OverrideValueSchema } from '../schemas/record.ts';
import type { OverrideValue } from '../schemas/record.ts';

/** The stored form of a wire value; RangeError for a value outside the union. */
export function overrideValueToStored(v: OverrideValue): Record<string, unknown> {
  const wire = OverrideValueSchema.safeParse(v);
  if (!wire.success) {
    throw new RangeError('not an override value');
  }
  const value = wire.data;
  const stored: Record<string, unknown> =
    value.targetType === 'money_row' && value.action === 'set'
      ? {
          target_type: value.targetType,
          action: value.action,
          amount_net_cents: value.amountNetCents,
          count: value.count,
        }
      : { target_type: value.targetType, action: value.action };
  if (!OverrideValueRowSchema.safeParse(stored).success) {
    throw new RangeError('the value has no stored form');
  }
  return stored;
}

/** The wire form of a stored value; RangeError for a value outside the money union. */
export function overrideValueFromStored(stored: unknown): OverrideValue {
  const row = OverrideValueRowSchema.safeParse(stored);
  if (!row.success) {
    throw new RangeError('not a stored override value');
  }
  const value = row.data;
  const wire =
    value.target_type === 'money_row' && value.action === 'set'
      ? {
          targetType: value.target_type,
          action: value.action,
          amountNetCents: value.amount_net_cents,
          count: value.count,
        }
      : { targetType: value.target_type, action: value.action };
  const parsed = OverrideValueSchema.safeParse(wire);
  if (!parsed.success) {
    throw new RangeError('the stored value has no wire form');
  }
  return parsed.data;
}
