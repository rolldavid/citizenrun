import { beforeAll, describe, expect, it } from 'vitest';
import { FIXTURE_CTX } from '../__fixtures__/office.fixtures.ts';
import { setStrictGlyphs } from '../layout-text.ts';
import { t } from '../regions/testing/support.ts';
import { headlineFitProblems, layoutHeadline } from '../templates/headline.tsx';
import {
  buildConfirmDistrictsModel,
  altText as confirmAltText,
  altTextSentences as confirmAltTextSentences,
} from './confirm-districts.ts';
import {
  buildSetLocationModel,
  altText as locationAltText,
  altTextSentences as locationAltTextSentences,
} from './set-location.ts';

beforeAll(() => {
  setStrictGlyphs(true);
});

const ctx = FIXTURE_CTX;

describe('CARD-set-location', () => {
  it('the prompt: a statement, what happens to the address, and no fact or source', () => {
    expect(buildSetLocationModel(t)).toEqual({
      kicker: { issueId: null, label: 'Your districts' },
      top: { kind: 'statement', text: 'See the offices on your own ballot.', steps: 'headline' },
      middle: {
        kind: 'location',
        paragraph: 'Your address finds your districts. It is never shown to anyone.',
        youLabel: 'You',
      },
      bottom: { kind: 'none' },
    });
  });

  it('alt text', () => {
    expect(locationAltTextSentences(null, t, ctx)).toEqual([
      'Set your location to see the offices on your own ballot.',
    ]);
    expect(locationAltText(null, t, ctx)).toBe(
      'Set your location to see the offices on your own ballot.',
    );
  });
});

describe('CARD-confirm-districts', () => {
  it('the same canvas with its own words', () => {
    expect(buildConfirmDistrictsModel(t)).toEqual({
      kicker: { issueId: null, label: 'Your districts' },
      top: { kind: 'statement', text: 'Your districts may have changed.', steps: 'headline' },
      middle: {
        kind: 'location',
        paragraph:
          'District lines were redrawn near you. Confirm your location to keep your offices right. It is never stored.',
        youLabel: 'You',
      },
      bottom: { kind: 'none' },
    });
  });

  it('alt text', () => {
    expect(confirmAltTextSentences(null, t, ctx)).toEqual([
      'District lines changed near you. Confirm your location.',
    ]);
    expect(confirmAltText(null, t, ctx)).toBe(
      'District lines changed near you. Confirm your location.',
    );
  });
});

describe('the prompts on the canvas', () => {
  it('each statement and paragraph is drawn whole, and the label keeps to six characters', () => {
    for (const model of [buildSetLocationModel(t), buildConfirmDistrictsModel(t)]) {
      expect(headlineFitProblems(model)).toEqual([]);
      const layout = layoutHeadline(model);
      expect(layout.statement.cut).toBe(false);
      expect(layout.location?.cut).toBe(false);
      if (model.middle.kind !== 'location' || model.top.kind !== 'statement') {
        throw new Error('Expected a prompt.');
      }
      expect(layout.statement.lines.map((line) => line.text).join(' ')).toBe(model.top.text);
      expect(layout.location?.paragraph.map((line) => line.text).join(' ')).toBe(
        model.middle.paragraph,
      );
      expect(Array.from(model.middle.youLabel).length).toBeLessThanOrEqual(6);
      expect(layout.location?.you.text).toBe('YOU');
    }
  });
});
