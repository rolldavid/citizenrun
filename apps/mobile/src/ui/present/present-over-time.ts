import type { TFunction } from '@citizenrun/shared';

import type { RoleLine } from '@/lib/view-models/over-time.types';

/** Two roles share the one line only where their words together are this short; shorter still beside a count. */
const TWO_ROLES_MAX = 48;
const TWO_AND_MORE_MAX = 36;

/** The parts of a line, one after another: "2015 to 2019 · Seat 3". */
export function joinDots(parts: readonly string[], t: TFunction): string {
  return parts.reduce(
    (head, next) => (head === '' ? next : t('common:overTime.joined', { head, next })),
    '',
  );
}

/** The same with how many more there are than the line says; the dot stays with the number. */
export function dotsAndMore(parts: readonly string[], more: number, t: TFunction): string {
  const head = joinDots(parts, t);
  return more === 0 ? head : t('common:overTime.andMore', { head, count: more });
}

/** The roles the one line says, each once, and the ones it leaves out. */
export function shownRoles(roles: readonly Pick<RoleLine, 'text'>[]): {
  shown: string[];
  rest: string[];
} {
  const texts = [...new Set(roles.map(({ text }) => text))];
  const [first = '', second] = texts;
  const most = texts.length > 2 ? TWO_AND_MORE_MAX : TWO_ROLES_MAX;
  const both = second !== undefined && first.length + second.length <= most;
  const count = both ? 2 : 1;
  return { shown: texts.slice(0, count), rest: texts.slice(count) };
}

/**
 * The roles of a holder as one short line: the most important first, a second one where both are
 * short, and how many more there are. Null for a holder with none.
 */
export function presentRoleLine(
  roles: readonly Pick<RoleLine, 'text'>[],
  t: TFunction,
): string | null {
  const { shown, rest } = shownRoles(roles);
  return shown.length === 0 ? null : dotsAndMore(shown, rest.length, t);
}
