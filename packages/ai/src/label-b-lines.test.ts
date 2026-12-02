import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { AiUsage } from '../pricing.ts';
import { LABEL_B_REJECTIONS, labelBUnits } from './label-b-lines.ts';
import type { LabelBRejection, LabelBValues } from './label-b-lines.ts';
import { parseLabelB } from './labels.ts';
import type { LabelVocabulary } from './labels.ts';
import { LABEL_B_INSTRUCTION } from './prompts/label-v1.ts';
import type { AiOutcome } from './types.ts';

type Block = { text: string; citedTexts: string[] };
type Fixture = {
  vocabulary: LabelVocabulary;
  answers: {
    form: string;
    blocks: Block[];
    expected: {
      lines: {
        issue: string;
        family: string;
        country: string | null;
        direction: string;
        clean: string;
        cited: number;
      }[];
      rejected: LabelBRejection[];
    };
  }[];
};

// Real pass B answers of spike 22 (prompt label-v1), copied verbatim: the model's text blocks and
// the API's cited texts. They hold a measure's own words and the model's prose, nothing about a person.
const FIXTURE = JSON.parse(
  readFileSync(new URL('./__fixtures__/label-b/answers.json', import.meta.url), 'utf8'),
) as Fixture;
const V = FIXTURE.vocabulary;
const NO_LABEL_FORM = 'no line in the form of a label';

const USAGE: AiUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  cacheReadTokens: 0,
};

function answer(blocks: readonly Block[]): AiOutcome {
  return { kind: 'end_turn', blocks, usage: USAGE };
}

function read(line: string): LabelBValues | LabelBRejection | 'not a label' {
  const units = labelBUnits(line, V);
  return units[0]?.read ?? 'not a label';
}

describe('pass B answers as the model wrote them', () => {
  it('every real answer parses to its values or is rejected for a stated reason', () => {
    let parsed = 0;
    for (const { form, blocks, expected } of FIXTURE.answers) {
      const result = parseLabelB(answer(blocks), V);
      if (result.kind !== 'lines') throw new Error(`${form}: ${result.kind}`);
      const lines = result.lines.map(({ citedTexts, ...values }) => ({
        ...values,
        cited: citedTexts.length,
      }));
      expect({ form, lines, rejected: result.rejected }).toEqual({ form, ...expected });
      for (const reason of result.rejected) expect(LABEL_B_REJECTIONS).toContain(reason);
      if (lines.length > 0) {
        parsed += 1;
        // A read line always has a cited text to ground (collect drops one without).
        for (const line of lines) expect(line.cited, form).toBeGreaterThan(0);
      } else if (result.rejected.length === 0) {
        expect(form.startsWith(NO_LABEL_FORM), form).toBe(true);
      }
    }
    expect(parsed).toBe(20);
    expect(FIXTURE.answers).toHaveLength(32);
  });

  it('every cited text of a read line is one of the answer’s cited texts', () => {
    for (const { blocks } of FIXTURE.answers) {
      const all = new Set(blocks.flatMap((block) => block.citedTexts));
      const result = parseLabelB(answer(blocks), V);
      if (result.kind !== 'lines') continue;
      for (const line of result.lines) {
        for (const cited of line.citedTexts) expect(all.has(cited)).toBe(true);
      }
    }
  });
});

describe('the line form of the instruction', () => {
  it('the instruction’s example line reads as the label it shows', () => {
    const example = LABEL_B_INSTRUCTION.split('\n')
      .find((line) => line.startsWith('An example of the form only: '))
      ?.slice('An example of the form only: '.length);
    expect(example).toBeDefined();
    expect(read(example ?? '')).toEqual({
      issue: 'defund-israel',
      family: 'defund-israel.military-aid-israel',
      country: 'IL',
      direction: 'reverses',
      clean: 'clean',
    });
  });

  it('a line in the instruction’s form takes the sentence cited on it', () => {
    const result = parseLabelB(
      answer([
        {
          text: 'foreign-wars, foreign-wars.remove-forces-iran, IR, advances, clean: ',
          citedTexts: [],
        },
        {
          text: 'Congress directs the President to remove forces.',
          citedTexts: ['Congress directs'],
        },
        { text: '\nclimate, climate.emission-limits, none, reverses, mixed: ', citedTexts: [] },
        { text: 'No funds may be used.', citedTexts: ['No funds may be used'] },
      ]),
      V,
    );
    expect(result).toEqual({
      kind: 'lines',
      lines: [
        {
          issue: 'foreign-wars',
          family: 'foreign-wars.remove-forces-iran',
          country: 'IR',
          direction: 'advances',
          clean: 'clean',
          citedTexts: ['Congress directs'],
        },
        {
          issue: 'climate',
          family: 'climate.emission-limits',
          country: null,
          direction: 'reverses',
          clean: 'mixed',
          citedTexts: ['No funds may be used'],
        },
      ],
      rejected: [],
    });
  });
});

describe('the values stay strict', () => {
  it('rejects what is unknown, missing or ambiguous', () => {
    const cases: [string, LabelBRejection][] = [
      ['climate, climate.unknown, none, advances, clean', 'family'],
      ['Forces abroad | remove-forces-iran | IR | advances | clean', 'family'],
      [
        'climate | climate.clean-standards (climate.emission-limits) | none | advances | clean',
        'family_ambiguous',
      ],
      ['climate (defund-israel) | climate.clean-standards | none | advances | clean', 'issue'],
      ['defund-israel | climate.emission-limits | none | advances | clean', 'issue_mismatch'],
      ['foreign-wars | foreign-wars.remove-forces-iran | FR | advances | clean', 'country'],
      ['foreign-wars | foreign-wars.remove-forces-iran | Iran | advances | clean', 'country'],
      ['foreign-wars | foreign-wars.remove-forces-iran | IR (IL) | advances | clean', 'country'],
      ['climate | climate.emission-limits | none | unclear | clean', 'direction'],
      ['climate | climate.emission-limits | none | advances (weak) | clean', 'direction'],
      ['climate | climate.emission-limits | none | advances | partly', 'clean'],
      ['climate | climate.emission-limits | none | advances | clean or mixed', 'clean'],
      ['climate | Country: none | climate.emission-limits | advances | clean', 'field_label'],
      ['climate | climate.emission-limits | advances | clean', 'field_count'],
    ];
    for (const [line, reason] of cases) expect([line, read(line)]).toEqual([line, reason]);
  });

  it('reads ids and words in any case and a code beside its name', () => {
    expect(read('- **CLIMATE** | Climate.Emission-Limits | NONE | **Reverses** | Mixed.')).toEqual({
      issue: 'climate',
      family: 'climate.emission-limits',
      country: null,
      direction: 'reverses',
      clean: 'mixed',
    });
    expect(read('1. foreign-wars / remove-forces-iran / Iran (IR) / advances / clean')).toEqual({
      issue: 'foreign-wars',
      family: 'foreign-wars.remove-forces-iran',
      country: 'IR',
      direction: 'advances',
      clean: 'clean',
    });
  });

  it('skips prose, a table header and a table rule', () => {
    const text = [
      '| Issue | Family | Country | Direction | Clean or mixed |',
      '| --- | --- | --- | --- | --- |',
      '| climate | climate.emission-limits | none | advances | clean |',
      'A yes vote advances the effect, so the measure, as written, is clean.',
      'The bill reverses, in part, the rule, and it is mixed, with riders.',
      'Issue: climate is touched.',
    ].join('\n');
    const units = labelBUnits(text, V);
    expect(units.map((unit) => unit.read)).toEqual([
      {
        issue: 'climate',
        family: 'climate.emission-limits',
        country: null,
        direction: 'advances',
        clean: 'clean',
      },
      'field_count',
    ]);
  });

  it('a group of adjacent lines keeps only the citations on each line', () => {
    const result = parseLabelB(
      answer([
        { text: 'climate | climate.emission-limits | none | advances | clean\n', citedTexts: [] },
        { text: 'climate | climate.clean-standards | none | advances | clean\n\n', citedTexts: [] },
        { text: 'Prose after both lines.', citedTexts: ['shared'] },
      ]),
      V,
    );
    if (result.kind !== 'lines') throw new Error(result.kind);
    expect(result.lines.map((line) => line.citedTexts)).toEqual([[], []]);
  });
});
