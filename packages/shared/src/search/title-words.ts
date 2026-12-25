import { startsWithQuestionWord } from './normalize.ts';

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
