import { formatNumber } from '@citizenrun/shared';
import type { TFunction, UserSummary } from '@citizenrun/shared';

const AT = '@';

export function handleOf(user: UserSummary): string {
  return AT + user.handle;
}

/** Somebody by the name they gave themselves and the one nobody else can have. */
export function whoOf(user: UserSummary | null, t: TFunction): string {
  if (user === null) return t('messages:members.hidden');
  return user.name === null
    ? handleOf(user)
    : t('sealed:ask.who', { name: user.name, handle: user.handle });
}

/** A count as the words take it: for their form, and as it is written. */
export function countOf(count: number, locale: string): { count: number; n: string } {
  return { count, n: formatNumber(count, locale) };
}
