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
 * How many more hold an office than the page names, in the one wording of the app and the public
 * pages (D-1140): "3 more holders not listed". Null for none. It stands after the names, so nobody
 * takes them for the whole board; an office of which no name is known says nothing (D-1175).
 */
export function holdersNotKnownText(count: number, t: TFunction): string | null {
  return count <= 0 ? null : t('office:holder.notKnown', { count });
}
