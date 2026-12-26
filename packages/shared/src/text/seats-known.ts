import type { TFunction } from '../i18n/format/t-function.ts';

/**
 * Whether an office's number of seats is said not to be known (D-1111). Only `false` says so: an
 * answer from a server that does not send the field yet says nothing about it.
 */
export function seatsNotKnown(office: { seatsKnown?: boolean }): boolean {
  return office.seatsKnown === false;
}

/**
 * How many holders of an office nobody can name, in the one wording of the app and the public pages
 * (D-1140): "3 holders not known yet", and "Holder not known yet" of an office of one. Null for none.
 */
export function holdersNotKnownText(
  office: { seats: number; seatsKnown?: boolean },
  count: number,
  t: TFunction,
): string | null {
  if (count <= 0) {
    return null;
  }
  return office.seats === 1 && !seatsNotKnown(office)
    ? t('office:holder.notKnownOne')
    : t('office:holder.notKnown', { count });
}
