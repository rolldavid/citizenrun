import type { TFunction } from '../i18n/format/t-function.ts';
import { sentOrNull } from './sent-or-null.ts';

/**
 * Whether an office's number of seats is said not to be known (D-1111). Only `false` says so: an
 * answer from a server that does not send the field yet says nothing about it.
 */
export function seatsNotKnown(office: { seatsKnown?: boolean }): boolean {
  return office.seatsKnown === false;
}

/**
 * Whether the page of an office says that nobody knows how many hold it, the same in the app and on
 * the public page. A placeholder's one notice says that of all its details, so its own sentence
 * stands only beside a holder, or once the government has ended.
 */
export function saysSeatsNotKnown(office: {
  seatsKnown?: boolean;
  placeholder: boolean;
  endedOn?: string | null;
  officeholders: readonly unknown[];
}): boolean {
  if (!seatsNotKnown(office)) return false;
  return (
    !office.placeholder || sentOrNull(office.endedOn) !== null || office.officeholders.length > 0
  );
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
