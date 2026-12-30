import type { TFunction } from '../i18n/format/t-function.ts';
import { partyLabel } from '../text/party-label.ts';
import type { PartyFacts } from './depth.types.ts';
import type { RoleLine } from './over-time.types.ts';

// The words of a line that the pages of an office and of a person share.

/** What the words of a page are made for: the language, the time, and the time zone of the office. */
export type PageCtx = { locale: string; now: Date; zone?: string | null };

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

/**
 * The party of a holder or a candidate in words, for the line under the name: one party, or the
 * parties a fusion candidate runs under. Null where no party is known, where the sources name more
 * than one, and on a ballot that names none: the row then says nothing of it (D-1175).
 */
export function partyWords(facts: PartyFacts, t: TFunction): string | null {
  const { party, fusion, partisan, disputed } = facts;
  if (partisan === false || disputed || party === null) {
    return null;
  }
  return t('common:party.lines', {
    parties: [party, ...fusion.filter((line) => line !== party)]
      .map((line) => partyLabel(line, t))
      .join(t('common:party.fusionJoin')),
  });
}

/**
 * Joins words into one list, in the catalog's patterns: "Pay", "Pay and hours", "Pay, hours, and
 * benefits". No items give the empty string. Every joined list of words goes through here.
 */
export function formatList(items: readonly string[], t: TFunction): string {
  const [first, second] = items;
  const last = items.at(-1);
  if (first === undefined || last === undefined) {
    return '';
  }
  if (second === undefined) {
    return first;
  }
  if (items.length === 2) {
    return t('common:list.pair', { first, second });
  }
  let head = first;
  for (const next of items.slice(1, -1)) {
    head = t('common:list.joiner', { head, next });
  }
  return t('common:list.series', { head, last });
}
