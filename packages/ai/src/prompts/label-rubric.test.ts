import { describe, expect, it } from 'vitest';
import { estimateTokens } from '../tokens.ts';
import { labelFixedBlock, labelRubricBlock, measureKeyDisplay } from './label-rubric.ts';
import type { RubricForPrompt } from './label-rubric.ts';
import { LABEL_RULES_V1 } from './label-v1.ts';

type FixtureFamily = RubricForPrompt['issues'][number]['families'][number];

function family(id: string, change: Partial<FixtureFamily> = {}): FixtureFamily {
  return {
    id,
    topicName: `Fixture topic ${id}`,
    effectPhrase: `set a fixture limit for ${id}`,
    reversePhrase: `remove a fixture limit for ${id}`,
    outcomeName: `fixture limits for ${id}`,
    exclusions: [],
    country: null,
    counted: [],
    notCounted: [],
    ...change,
  };
}

const TWO_ISSUES: RubricForPrompt = {
  issues: [
    {
      id: 'rent-housing',
      topicName: 'Housing costs',
      families: [
        family('rent-housing.limit-rent-increases', {
          topicName: 'Rent limits',
          effectPhrase: 'limit how much rent can rise each year',
          reversePhrase: 'remove or loosen a limit on how much rent can rise',
          outcomeName: 'limits on rent increases',
          exclusions: ['Not: censures', 'Not: confirmation procedure'],
          counted: ['openstates:ocd-bill/fec5d690-b840-494a-af94-9a0ffef2a20b'],
        }),
        family('rent-housing.allow-more-homes', {
          topicName: 'Housing: more homes',
          effectPhrase: 'allow more homes on land now zoned for fewer',
          reversePhrase: 'keep limits on homes',
          outcomeName: 'more homes',
        }),
      ],
    },
    {
      id: 'foreign-wars',
      topicName: 'Forces abroad',
      families: [
        family('foreign-wars.remove-forces-iran', {
          topicName: 'Forces abroad: Iran',
          effectPhrase: 'direct the President to remove US forces from hostilities with Iran',
          reversePhrase: 'authorize force against Iran',
          outcomeName: 'removal of US forces from hostilities with Iran',
          country: 'IR',
          counted: ['congress:119:hconres:40', 'congress:119:sjres:59'],
          notCounted: ['congress:119:hconres:84'],
        }),
      ],
    },
  ],
};

const EXPECTED_TWO_ISSUES = `Rubric
Issue rent-housing: Housing costs
Family rent-housing.allow-more-homes: Housing: more homes
Advances: a yes vote would allow more homes on land now zoned for fewer
Reverses: a yes vote would keep limits on homes
Outcome: more homes
Country: none
Exclusions: none
Measures of this family: none
Not measures of this family: none

Family rent-housing.limit-rent-increases: Rent limits
Advances: a yes vote would limit how much rent can rise each year
Reverses: a yes vote would remove or loosen a limit on how much rent can rise
Outcome: limits on rent increases
Country: none
Exclusions: Not: censures; Not: confirmation procedure
Measures of this family: Open States bill ocd-bill/fec5d690-b840-494a-af94-9a0ffef2a20b
Not measures of this family: none

Issue foreign-wars: Forces abroad
Family foreign-wars.remove-forces-iran: Forces abroad: Iran
Advances: a yes vote would direct the President to remove US forces from hostilities with Iran
Reverses: a yes vote would authorize force against Iran
Outcome: removal of US forces from hostilities with Iran
Country: IR
Exclusions: none
Measures of this family: H.Con.Res. 40 (119th Congress); S.J.Res. 59 (119th Congress)
Not measures of this family: H.Con.Res. 84 (119th Congress)`;

describe('the label rubric block', () => {
  it('measureKeyDisplay', () => {
    expect(measureKeyDisplay('congress:118:hr:6126')).toBe('H.R. 6126 (118th Congress)');
    expect(measureKeyDisplay('congress:119:sjres:41')).toBe('S.J.Res. 41 (119th Congress)');
    expect(measureKeyDisplay('congress:101:hres:3')).toBe('H.Res. 3 (101st Congress)');
    expect(measureKeyDisplay('congress:112:s:5')).toBe('S. 5 (112th Congress)');
    expect(measureKeyDisplay('congress:102:sres:7')).toBe('S.Res. 7 (102nd Congress)');
    expect(measureKeyDisplay('congress:113:hjres:1')).toBe('H.J.Res. 1 (113th Congress)');
    expect(measureKeyDisplay('congress:103:sconres:2')).toBe('S.Con.Res. 2 (103rd Congress)');
    expect(measureKeyDisplay('openstates:ocd-bill/fec5d690-b840-494a-af94-9a0ffef2a20b')).toBe(
      'Open States bill ocd-bill/fec5d690-b840-494a-af94-9a0ffef2a20b',
    );
    for (const bad of [
      'congress:119:xr:1',
      'congress:119:hr:0',
      'hr 1834',
      'openstates:ocd-vote/x',
    ]) {
      expect(() => measureKeyDisplay(bad), bad).toThrow(RangeError);
    }
  });

  it('the block is deterministic and follows the layout', () => {
    expect(labelRubricBlock(TWO_ISSUES)).toBe(EXPECTED_TWO_ISSUES);
    expect(labelRubricBlock(structuredClone<RubricForPrompt>(TWO_ISSUES))).toBe(
      EXPECTED_TWO_ISSUES,
    );
    expect(labelRubricBlock(TWO_ISSUES).endsWith('\n')).toBe(false);
  });

  it('the fixed block starts with the label rules', () => {
    const block = labelFixedBlock(TWO_ISSUES);
    expect(block.startsWith(`${LABEL_RULES_V1}\n\nRubric\n`)).toBe(true);
    expect(block).toBe(`${LABEL_RULES_V1}\n\n${EXPECTED_TWO_ISSUES}`);
  });

  it('the fixed block of a five-issue rubric is above the 512-token cache minimum', () => {
    const issues = ['rent-housing', 'climate', 'medicare-for-all', 'defund-israel', 'foreign-wars'];
    const rubric: RubricForPrompt = {
      issues: issues.map((id) => ({
        id,
        topicName: `Fixture heading ${id}`,
        families: [family(`${id}.fixture-family`)],
      })),
    };
    const block = labelFixedBlock(rubric);
    expect(Math.ceil(block.length / 2.5)).toBeGreaterThan(512);
    expect(estimateTokens(block.length)).toBeGreaterThan(512);
  });
});
