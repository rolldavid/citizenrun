// Two printings of one single-seat county office: do they name one person?
// Used only as a check of the cited list by a second list, never to join people across offices.
import { nameKey, parseName } from '@citizenrun/shared';
import { NICKNAME_INDEX } from './party-table.ts';

const words = (s: string | null) => (nameKey(s, null) ?? '').split(' ').filter(Boolean);

function read(printed: string) {
  // Close up curly or doubled quotes and the points of initials: “T.K.“ and J.P. are "TK" and JP.
  const text = printed
    .replace(/[“”„]/gu, '"')
    .replace(/(\S)"([^"]+)"/gu, '$1 "$2"')
    .replace(/\b((?:\p{Lu}\.\s?){2,})(?=\s|"|$)/gu, (m) => m.replace(/[.\s]/gu, '') + ' ')
    .replace(/\b(\p{Lu}\.\p{Lu})(?=\s)/gu, (m) => m.replace('.', ''));
  const p = parseName(text, 'first_last');
  return {
    first: words(p.first).join(' '),
    middle: words(p.middle),
    last: nameKey(null, p.last),
    suffix: p.suffix,
    nick: words(p.nickname).join(' '),
  };
}
type Read = ReturnType<typeof read>;

const startsOrIs = (a: string, b: string) =>
  a === b || (a.length === 1 && b.startsWith(a)) || (b.length === 1 && a.startsWith(b));
const middlesAgree = (a: readonly string[], b: readonly string[]) =>
  a.length === 0 || b.length === 0 || startsOrIs(a[0] ?? '', b[0] ?? '');
/** "S. Craig Peavy" is read as "Craig Peavy": one leading initial, then a full given name. */
const withoutLead = (n: Read): Read | null =>
  n.first.length === 1 && (n.middle[0]?.length ?? 0) > 1
    ? { ...n, first: n.middle[0] ?? '', middle: n.middle.slice(1) }
    : null;

export type SameOfficer = 'same' | 'initial' | 'nickname' | null;

function given(a: Read, b: Read): SameOfficer {
  if (!a.first || !b.first || !middlesAgree(a.middle, b.middle)) return null;
  if (a.first === b.first)
    return a.first.length === 1
      ? null
      : a.middle.join(' ') === b.middle.join(' ')
        ? 'same'
        : 'initial';
  if (a.first.length < 2 || b.first.length < 2) return null;
  // A full middle name on one side only is a second difference: hold it.
  if (
    (!a.middle.length || !b.middle.length) &&
    [...a.middle, ...b.middle].some((m) => m.length > 1)
  )
    return null;
  return a.nick === b.first || b.nick === a.first || NICKNAME_INDEX.get(a.first)?.has(b.first)
    ? 'nickname'
    : null;
}

export function sameOfficer(left: string, right: string): SameOfficer {
  const a = read(left);
  const b = read(right);
  if (!a.last || a.last !== b.last || a.suffix !== b.suffix) return null;
  const direct = given(a, b);
  if (direct) return direct;
  const x = withoutLead(a);
  const y = withoutLead(b);
  // The same leading initial on both sides is dropped; two different ones are two people.
  if (x && y) return a.first === b.first ? given(x, y) : null;
  return x ? given(x, b) : y ? given(a, y) : null;
}
