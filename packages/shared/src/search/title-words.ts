import { common } from '../i18n/en/common.ts';
import { QUESTION_WORDS, startsWithQuestionWord } from './normalize.ts';
import { nameMatch } from './person-name.ts';

/** What the holder or the body of an office is called. */
const ROLE_WORDS: ReadonlySet<string> = new Set(
  (
    'administrator alderman alderperson assessor attorney auditor board chancellor clerk collector ' +
    'commission commissioner committee committeeman committeeperson committeewoman comptroller ' +
    'constable controller coroner council councillor councilman councilmember councilor ' +
    'councilwoman delegate director executive governor judge justice magistrate marshal mayor ' +
    'member moderator officer president prosecutor prothonotary recorder regent registrar ' +
    'representative secretary selectman senate senator sheriff solicitor superintendent supervisor ' +
    'surveyor treasurer trustee'
  ).split(' '),
);

/**
 * Whether a normalized text may be the title of an office, as "school board" or "judge of probate":
 * it holds such a word and asks no question. "sheriff budget" passes too, so the caller also asks
 * that a title holds every word.
 */
export function isTitleText(normalized: string): boolean {
  return (
    !startsWithQuestionWord(normalized) &&
    normalized.split(' ').some((word) => ROLE_WORDS.has(word) || ROLE_WORDS.has(word.slice(0, -1)))
  );
}

/** What the name of a government ends with. */
export const KIND_WORDS: ReadonlySet<string> = new Set(
  'borough city county municipality parish town township village'.split(' '),
);

/**
 * Whether the last of several typed words begins what an office or its place is called, a state's
 * name or a word of the synonyms ("clay cou", "clay ken", "austin sch"), and one of the found `offices`, each its title and place,
 * holds the words before it. Such a text asks for offices, though a surname may begin so too.
 */
export function beginsOfficeWord(
  normalized: string,
  offices: readonly string[],
  synonyms: ReadonlyMap<string, readonly string[]>,
): boolean {
  const words = normalized.split(' ');
  const last = words.pop();
  if (last === undefined || words.length === 0) {
    return false;
  }
  const known = [
    ...ROLE_WORDS,
    ...KIND_WORDS,
    ...Object.values(common.state).map((name) => name.toLowerCase()),
    ...[...synonyms].flat(2),
  ].flatMap((term) => term.split(' '));
  if (!known.some((word) => word.startsWith(last))) {
    return false;
  }
  // No office is found by a question word: "will cou".
  const before = words.filter((word) => !QUESTION_WORDS.has(word)).join(' ');
  return offices.some((office) => {
    const match = before === '' ? 'words' : nameMatch(office, before);
    return match === 'whole' || match === 'words';
  });
}
