import type { CarouselScope } from '@citizenrun/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { HEADLINE_FIXTURES } from '../__fixtures__/headline.fixtures.ts';
import { FIXTURE_CTX } from '../__fixtures__/office.fixtures.ts';
import { CANVAS } from '../canvas.ts';
import { measureText, setStrictGlyphs } from '../layout-text.ts';
import { t } from '../regions/testing/support.ts';
import { headlineFitProblems, layoutHeadline } from '../templates/headline.tsx';
import type { PaidOfficesData } from './card-data.ts';
import { altText, altTextSentences, buildPaidTitleModel } from './paid-offices.ts';

beforeAll(() => {
  setStrictGlyphs(true);
});

const ctx = FIXTURE_CTX;
const data = HEADLINE_FIXTURES.paidTitle;

function withScope(scope: CarouselScope): PaidOfficesData {
  return { ...data, scope };
}

describe('CARD-paid-offices', () => {
  it('the title page of four offices of the state', () => {
    expect(buildPaidTitleModel(data, t, ctx)).toEqual({
      kicker: { issueId: null, label: 'Paid offices' },
      top: {
        kind: 'titlePage',
        number: '$40,000',
        sentence: 'or more a year, at offices in your state.',
      },
      // The banknote on the brand's tile: the card has no issue.
      middle: { kind: 'bigIcon', iconIssueId: 'money-in-politics', fill: 'text' },
      bottom: { kind: 'pager', note: 'In your state', pages: 5 },
    });
  });

  it('the sentence and the note follow where the offices are', () => {
    expect(buildPaidTitleModel(withScope('districts'), t, ctx)).toMatchObject({
      top: { sentence: 'or more a year, at offices near you.' },
      bottom: { note: 'In your districts' },
    });
    expect(buildPaidTitleModel(withScope('nation'), t, ctx)).toMatchObject({
      top: { sentence: 'or more a year, at offices across the country.' },
      bottom: { note: 'Across the country' },
    });
  });

  it('the figure is the threshold in full, and fits the measure', () => {
    for (const [cents, figure] of [
      [4000000, '$40,000'],
      [12500000, '$125,000'],
      [125000000, '$1,250,000'],
    ] as const) {
      const model = buildPaidTitleModel({ ...data, thresholdCents: cents }, t, ctx);
      expect(model.top).toMatchObject({ number: figure });
      const drawn = layoutHeadline(model).figure;
      expect(drawn?.text).toBe(figure);
      expect(
        measureText(figure, { face: 'bold', size: drawn?.size ?? 0 }),
        figure,
      ).toBeLessThanOrEqual(CANVAS.measure);
      for (const scope of ['districts', 'state', 'nation'] as const) {
        expect(
          headlineFitProblems(
            buildPaidTitleModel({ scope, thresholdCents: cents, offices: data.offices }, t, ctx),
          ),
          `${figure} ${scope}`,
        ).toEqual([]);
      }
    }
  });

  it('alt text: the threshold, then where the offices are', () => {
    expect(altTextSentences(data, t, ctx)).toEqual([
      'Offices that pay $40,000 or more a year.',
      'They are in your state.',
    ]);
    expect(altText(withScope('districts'), t, ctx)).toBe(
      'Offices that pay $40,000 or more a year. They are in your districts.',
    );
    expect(altText(withScope('nation'), t, ctx)).toBe(
      'Offices that pay $40,000 or more a year. They are across the country.',
    );
  });
});
