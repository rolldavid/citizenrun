type ResultKey = 'common:voteResult.passed' | 'common:voteResult.failed';

/**
 * The result of a vote in words. Sources write a plain pass or fail in many forms ("pass",
 * "PASSED", "Failed."); those read in one. Any other result is the source's own words, without its
 * full stop, because the sentence around it has one.
 */
export function voteResultWords(result: string, t: (key: ResultKey) => string): string {
  const words = result.trim().replace(/\.$/u, '');
  if (/^pass(?:ed|es)?$/iu.test(words)) {
    return t('common:voteResult.passed');
  }
  return /^fail(?:ed|s)?$/iu.test(words) ? t('common:voteResult.failed') : words;
}
