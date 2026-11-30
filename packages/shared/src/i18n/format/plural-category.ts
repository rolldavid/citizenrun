/**
 * The plural category of `count` in `locale` (`one`, `other` and the rest of CLDR's six). A sentence
 * with two counted nouns takes the second noun's category as its i18next context.
 */
export function pluralCategory(count: number, locale: string): Intl.LDMLPluralRule {
  return new Intl.PluralRules(locale).select(count);
}
