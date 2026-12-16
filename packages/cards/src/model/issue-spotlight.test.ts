import { ISSUE_IDS } from '@citizenrun/shared';
import type { CarouselScope } from '@citizenrun/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { HEADLINE_FIXTURES } from '../__fixtures__/headline.fixtures.ts';
import { FIXTURE_CTX } from '../__fixtures__/office.fixtures.ts';
import { setStrictGlyphs } from '../layout-text.ts';
import { t } from '../regions/testing/support.ts';
import { headlineFitProblems, layoutHeadline } from '../templates/headline.tsx';
import type { IssueSpotlightData } from './card-data.ts';
import { altText, altTextSentences, buildSpotlightTitleModel } from './issue-spotlight.ts';

beforeAll(() => {
  setStrictGlyphs(true);
});

const ctx = FIXTURE_CTX;
const data = HEADLINE_FIXTURES.spotlightTitle;

function withScope(scope: CarouselScope): IssueSpotlightData {
  return { ...data, scope };
}

describe('CARD-issue-spotlight', () => {
  it('the title page of five offices near the viewer', () => {
    expect(buildSpotlightTitleModel(data, t, ctx)).toEqual({
      kicker: { issueId: 'data-centers-ai', label: 'Data centers' },
      top: {
        kind: 'titlePage',
        number: '5',
        sentence: 'offices near you that decide data center deals.',
      },
      middle: { kind: 'bigIcon', iconIssueId: 'data-centers-ai', fill: 'issue' },
      bottom: { kind: 'pager', note: 'In your districts', pages: 6 },
    });
  });

  it('the sentence says "near you" only for the viewer\'s own districts', () => {
    expect(buildSpotlightTitleModel(withScope('state'), t, ctx)).toMatchObject({
      top: { sentence: 'offices that decide data center deals.' },
      bottom: { note: 'In your state' },
    });
    expect(buildSpotlightTitleModel(withScope('nation'), t, ctx)).toMatchObject({
      top: { sentence: 'offices that decide data center deals.' },
      bottom: { note: 'Across the country' },
    });
  });

  it('the figure and the pager count the offices', () => {
    const three = { ...data, offices: data.offices.slice(0, 3) };
    expect(buildSpotlightTitleModel(three, t, ctx)).toMatchObject({
      top: { number: '3' },
      bottom: { pages: 4 },
    });
  });

  it('an issue this build does not know has no title page and no alt text', () => {
    const unknown = { ...data, issueId: 'fixture-issue' };
    expect(buildSpotlightTitleModel(unknown, t, ctx)).toBeNull();
    expect(altTextSentences(unknown, t, ctx)).toEqual([]);
    expect(altText(unknown, t, ctx)).toBe('');
  });

  it('alt text: the count and the issue by its short name, then where the offices are', () => {
    expect(altTextSentences(data, t, ctx)).toEqual([
      '5 offices that can move Data centers.',
      'They are in your districts.',
    ]);
    expect(altText(withScope('state'), t, ctx)).toBe(
      '5 offices that can move Data centers. They are in your state.',
    );
    expect(altText(withScope('nation'), t, ctx)).toBe(
      '5 offices that can move Data centers. They are across the country.',
    );
    expect(altText({ ...data, offices: data.offices.slice(0, 1) }, t, ctx)).toBe(
      '1 office that can move Data centers. They are in your districts.',
    );
  });

  it('every issue has its two sentences, and each wraps whole over the tile', () => {
    for (const issueId of ISSUE_IDS) {
      for (const scope of ['districts', 'state', 'nation'] as const) {
        const model = buildSpotlightTitleModel({ ...data, issueId, scope }, t, ctx);
        if (model === null || model.top.kind !== 'titlePage') {
          throw new Error(`${issueId} has no title page`);
        }
        const { sentence } = model.top;
        expect(
          sentence.startsWith(scope === 'districts' ? 'offices near you that ' : 'offices that '),
        ).toBe(true);
        expect(sentence.endsWith('.'), issueId).toBe(true);
        expect(model.kicker.issueId, issueId).toBe(issueId);
        expect(headlineFitProblems(model), `${issueId} ${scope}`).toEqual([]);
        expect(layoutHeadline(model).statement.lines.length, issueId).toBeLessThanOrEqual(4);
      }
    }
  });
});
