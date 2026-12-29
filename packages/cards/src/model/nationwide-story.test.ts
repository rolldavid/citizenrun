import { createI18n } from '@citizenrun/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { HEADLINE_FIXTURES } from '../__fixtures__/headline.fixtures.ts';
import { FIXTURE_CTX } from '../__fixtures__/office.fixtures.ts';
import { illustrationFor } from '../art/illustration.ts';
import { OFFICE_TYPE_ILLUSTRATION } from '../generated/office-type-illustrations.ts';
import { setStrictGlyphs } from '../layout-text.ts';
import { t } from '../regions/testing/support.ts';
import { headlineFitProblems, layoutHeadline } from '../templates/headline.tsx';
import { camelKey } from './keys.ts';
import { altText, altTextSentences, buildStoryModel, hasStory } from './nationwide-story.ts';

beforeAll(() => {
  setStrictGlyphs(true);
});

const ctx = FIXTURE_CTX;
const data = HEADLINE_FIXTURES.story;
const withFacts = HEADLINE_FIXTURES.storyWithFacts;
const STATEMENT = 'Utility regulators are on the ballot in 11 states this year.';
const SOURCE = 'Election offices, checked Nov 9.';

describe('CARD-nationwide-story', () => {
  it('the story with neither count known: the statement and one source line', () => {
    expect(buildStoryModel(data, t, ctx)).toEqual({
      // The lead issue of the first office leads the kind.
      kicker: { issueId: 'utility-bills', label: 'Nationwide' },
      top: { kind: 'statement', text: STATEMENT, steps: 'headlineStory' },
      middle: { kind: 'art', illustrationId: 'utility-commission' },
      bottom: { kind: 'sources', sources: [SOURCE] },
    });
  });

  it('the story with both counts: two facts over the source line', () => {
    expect(buildStoryModel(withFacts, t, ctx)?.bottom).toEqual({
      kind: 'facts',
      facts: [
        {
          kind: 'figure',
          value: '14',
          aboutWord: null,
          label: 'Seats up',
          flag: false,
          dateLine: null,
        },
        {
          kind: 'figure',
          value: '6',
          aboutWord: null,
          label: 'With no filer yet',
          flag: false,
          dateLine: null,
        },
      ],
      sources: [SOURCE],
    });
  });

  it('the seats up stand alone where the seats with no filer are not known, never the other way', () => {
    expect(buildStoryModel(HEADLINE_FIXTURES.storySeatsUp, t, ctx)?.bottom).toEqual({
      kind: 'facts',
      facts: [
        {
          kind: 'figure',
          value: '14',
          aboutWord: null,
          label: 'Seats up',
          flag: false,
          dateLine: null,
        },
      ],
      sources: [SOURCE],
    });
    expect(buildStoryModel({ ...data, unfiledSeats: 6 }, t, ctx)?.bottom.kind).toBe('sources');
    // A count of none is a count.
    expect(buildStoryModel({ ...withFacts, unfiledSeats: 0 }, t, ctx)?.bottom).toMatchObject({
      kind: 'facts',
      facts: [{ value: '14' }, { value: '0' }],
    });
    expect(buildStoryModel({ ...withFacts, seatsUp: 12400 }, t, ctx)?.bottom).toMatchObject({
      facts: [{ value: '12.4K' }, { value: '6' }],
    });
  });

  it('the source line dates the newest check among the offices, and is left off with none', () => {
    const [first, ...rest] = data.offices;
    if (first === undefined) {
      throw new Error('The story has an office.');
    }
    const proof = first.fieldMeta.payAnnualCents;
    if (proof === undefined) {
      throw new Error('The story office has a proof of its pay.');
    }
    const newer = {
      ...first,
      fieldMeta: {
        ...first.fieldMeta,
        filingDeadline: { ...proof, checkedAt: '2026-11-13T08:00:00Z' },
      },
    };
    expect(buildStoryModel({ ...data, offices: [...rest, newer] }, t, ctx)?.bottom).toEqual({
      kind: 'sources',
      sources: ['Election offices, checked Nov 13.'],
    });
    const bare = data.offices.map((office) => ({ ...office, fieldMeta: {} }));
    expect(buildStoryModel({ ...data, offices: bare }, t, ctx)?.bottom).toEqual({ kind: 'none' });
    expect(buildStoryModel({ ...withFacts, offices: bare }, t, ctx)?.bottom).toMatchObject({
      kind: 'facts',
      sources: [],
    });
  });

  it('with no office the kicker is the kind alone', () => {
    expect(buildStoryModel({ ...data, offices: [] }, t, ctx)).toMatchObject({
      kicker: { issueId: null, label: 'Nationwide' },
      bottom: { kind: 'none' },
    });
  });

  it('an office type this build does not know has no story and no alt text', () => {
    const unknown = { ...data, officeType: { ...data.officeType, id: 'fixture-office-type' } };
    expect(buildStoryModel(unknown, t, ctx)).toBeNull();
    expect(altTextSentences(unknown, t, ctx)).toEqual([]);
    expect(altText(unknown, t, ctx)).toBe('');
  });

  it('alt text: the statement, then the states by their codes', () => {
    expect(altTextSentences(data, t, ctx)).toEqual([
      STATEMENT,
      'States: ZA, ZB, ZC, ZD, ZE, ZF, ZG, ZH, ZI, ZJ, ZK.',
    ]);
    expect(altText(withFacts, t, ctx)).toBe(
      `${STATEMENT} States: ZA, ZB, ZC, ZD, ZE, ZF, ZG, ZH, ZI, ZJ, ZK.`,
    );
  });

  it('every office type the catalog has a sentence for has a story, and no other has', () => {
    const i18n = createI18n();
    const typeIds = Object.keys(OFFICE_TYPE_ILLUSTRATION);
    const withStory = typeIds.filter((id) => i18n.exists(`cards:story.${camelKey(id)}`));
    expect(withStory.length).toBeGreaterThanOrEqual(42);
    expect(typeIds.filter(hasStory)).toEqual(withStory);
    // The two with none: no story page, so a missing key is never printed.
    for (const id of ['us-president', 'us-vice-president']) {
      expect(typeIds, id).toContain(id);
      expect(
        buildStoryModel({ ...data, officeType: { ...data.officeType, id } }, t, ctx),
      ).toBeNull();
    }
  });

  it('every story wraps whole over its drawing, in all 51 states', () => {
    const states = Array.from({ length: 51 }, () => 'ZZ');
    for (const id of Object.keys(OFFICE_TYPE_ILLUSTRATION).filter(hasStory)) {
      const model = buildStoryModel(
        { ...withFacts, officeType: { ...data.officeType, id }, states },
        t,
        ctx,
      );
      if (model === null || model.top.kind !== 'statement') {
        throw new Error(`${id} has no story`);
      }
      expect(model.top.text.endsWith(' are on the ballot in 51 states this year.'), id).toBe(true);
      expect(model.middle, id).toEqual({
        kind: 'art',
        illustrationId: illustrationFor(id),
      });
      expect(headlineFitProblems(model), id).toEqual([]);
      const layout = layoutHeadline(model);
      expect(layout.statement.cut, id).toBe(false);
      // The drawing is whole, at its full size, under the statement.
      expect(layout.art, id).toEqual({ x: 674, y: 570, size: 340 });
    }
  });
});
