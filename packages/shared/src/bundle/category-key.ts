// L-money-keys, the category breakdown form (T-money_category_breakdowns; D-946):
// `cat|<scope>|<cycle>|person|<person key>|<givers>` or `cat|<scope>|<cycle>|committee|<entity key>|<givers>`.
// The builder throws RangeError on an invalid part or a key longer than SourceKeySchema allows; the
// parser returns null for anything a builder does not make. A person key may hold `|`, so the
// subject key is everything between the fourth separator and the last.

const KEY_MAX = 600; // SourceKeySchema
const YEAR_MIN = 1976;
const YEAR_MAX = 2100;
/** A state, or a local scope `<ST>-<LOCAL>` of one. */
const STATE = /^[A-Z]{2}(?:-[A-Z0-9]{2,8})?$/;
const ENTITY_KEY =
  /^(?:fec:C\d{8}|org:[a-z0-9]+(?:-[a-z0-9]+)*|state:[A-Z]{2}(?:-[A-Z0-9]{2,8})?:[a-z0-9]+(?:-[a-z0-9]+)*)$/;
const ENTITY_KEY_MAX = 200;

export const CATEGORY_SUBJECT_KINDS = ['person', 'committee'] as const;
export type CategorySubjectKind = (typeof CATEGORY_SUBJECT_KINDS)[number];
export const CATEGORY_GIVERS = ['individuals', 'committees'] as const;
export type CategoryGivers = (typeof CATEGORY_GIVERS)[number];

export type CategoryBreakdownKeyParts = {
  readonly scope: string;
  readonly cycle: number;
  readonly subjectKind: CategorySubjectKind;
  readonly subjectKey: string;
  readonly givers: CategoryGivers;
};

function hasControl(s: string): boolean {
  for (let i = 0; i < s.length; i += 1) {
    const code = s.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

const isScope = (s: string): boolean => s === 'federal' || STATE.test(s);
/** A federal cycle is even; a state window's cycle is any year in range (F7). */
const isScopeCycle = (scope: string, cycle: number): boolean =>
  Number.isInteger(cycle) &&
  cycle >= YEAR_MIN &&
  cycle <= YEAR_MAX &&
  (scope !== 'federal' || cycle % 2 === 0);
const isSubjectKind = (s: string): s is CategorySubjectKind =>
  (CATEGORY_SUBJECT_KINDS as readonly string[]).includes(s);
const isGivers = (s: string): s is CategoryGivers =>
  (CATEGORY_GIVERS as readonly string[]).includes(s);
const isSubjectKey = (kind: CategorySubjectKind, key: string): boolean =>
  kind === 'person'
    ? key.length > 0 && !hasControl(key)
    : key.length <= ENTITY_KEY_MAX && ENTITY_KEY.test(key);

function fail(message: string): never {
  throw new RangeError(message);
}

/** The source_key of a category breakdown row. */
export function categoryBreakdownKey(
  scope: string,
  cycle: number,
  subjectKind: CategorySubjectKind,
  subjectKey: string,
  givers: CategoryGivers,
): string {
  if (!isScope(scope)) {
    fail('a money scope is federal, an upper-case state code or a local scope of a state');
  }
  if (!isScopeCycle(scope, cycle)) {
    fail('the cycle does not fit the scope');
  }
  if (!isSubjectKind(subjectKind)) {
    fail('a subject is a person or a committee');
  }
  if (!isSubjectKey(subjectKind, subjectKey)) {
    fail(
      subjectKind === 'person'
        ? 'a person key is non-empty with no control character'
        : 'a committee subject is an entity key',
    );
  }
  if (!isGivers(givers)) {
    fail('givers are individuals or committees');
  }
  const key = `cat|${scope}|${String(cycle)}|${subjectKind}|${subjectKey}|${givers}`;
  if (key.length > KEY_MAX) {
    fail('the key is longer than 600 characters');
  }
  return key;
}

/** The parts of a category breakdown key, or null when `key` is not exactly one the builder makes. */
export function parseCategoryBreakdownKey(key: string): CategoryBreakdownKeyParts | null {
  if (key.length > KEY_MAX || !key.startsWith('cat|')) {
    return null;
  }
  const parts = key.split('|');
  if (parts.length < 6) {
    return null;
  }
  const [, scope = '', cycleText = '', subjectKind = ''] = parts;
  const givers = parts.at(-1) ?? '';
  const subjectKey = parts.slice(4, -1).join('|');
  if (!/^[1-9][0-9]{3}$/.test(cycleText) || !isSubjectKind(subjectKind) || !isGivers(givers)) {
    return null;
  }
  const cycle = Number(cycleText);
  if (!isScope(scope) || !isScopeCycle(scope, cycle) || !isSubjectKey(subjectKind, subjectKey)) {
    return null;
  }
  return { scope, cycle, subjectKind, subjectKey, givers };
}
