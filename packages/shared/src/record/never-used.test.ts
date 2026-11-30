import { describe, expect, it } from 'vitest';
import { RECORD_NEVER_USED, scanRubricPhrase } from './never-used.ts';

const rules = (text: string, locale: 'en' | 'es' = 'en'): string[] =>
  scanRubricPhrase(text, locale).map((finding) => finding.rule);

describe('scanRubricPhrase', () => {
  it.each<[string, string[]]>([
    ['would limit rents', ['starts_with_would']],
    ['be pro-Israel', ['person_adjective']],
    ['vote against the budget', ['imperative']],
    ['let you keep more pay', ['second_person']],
    ['support a public option', ['imperative', 'supports_opposes']],
    ['remove a limit on greenhouse-gas emissions because of cost', ['motive', 'causal']],
    ['keep rents low as expected to', ['likely', 'forecast']],
    ['fund Iranian groups', ['identity']],
  ])('%j fails %j', (text, expected) => {
    expect(rules(text)).toEqual(expected);
  });

  it('a 121-character phrase fails length', () => {
    const text = 'a'.repeat(121);
    expect(rules(text)).toEqual(['length']);
    expect(rules('a'.repeat(120))).toEqual([]);
  });

  it.each([
    'limit how much rent can rise each year',
    'block or cut weapons or military aid to Israel',
    'direct the President to remove US forces from hostilities with Iran',
    'provide weapons or military aid to Israel',
  ])('%j passes', (text) => {
    expect(scanRubricPhrase(text, 'en')).toEqual([]);
  });

  it('is whole-word', () => {
    expect(rules('keep what was supported before')).toEqual(['supports_opposes']);
    expect(rules('keep what most members opposed')).toEqual([]);
    expect(rules('provide more support')).toEqual(['supports_opposes']);
    expect(rules('provide clean water')).toEqual([]);
  });

  it('gives the rule, the key and the matched text', () => {
    expect(scanRubricPhrase('be Pro-Israel', 'en')).toEqual([
      { rule: 'person_adjective', key: 'rubric', match: 'Pro-Israel' },
    ]);
  });

  it('scans Spanish phrases', () => {
    expect(rules('vota por la medida', 'es')).toEqual(['imperative']);
    expect(rules('usted paga menos', 'es')).toEqual(['second_person']);
    expect(rules('lo que tú pagas', 'es')).toEqual(['second_person']);
    expect(rules('would limit rents', 'es')).toEqual([]);
  });

  it('holds the eight record rules', () => {
    expect(RECORD_NEVER_USED.map((rule) => rule.id)).toEqual([
      'lean',
      'likely',
      'supports_opposes',
      'person_adjective',
      'grade',
      'motive',
      'money_cause',
      'mixed_category',
    ]);
    expect(RECORD_NEVER_USED.every((rule) => rule.source === 'L-never-used')).toBe(true);
  });
});
