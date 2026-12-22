import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { describe, expect, it, vi } from 'vitest';

import {
  fixturePositionModel,
  fixturePositionTemplate,
} from '@/lib/view-models/__fixtures__/civic';
import { positionsOf } from '@/lib/view-models/win';
import type { PositionView } from '@/lib/view-models/win.types';

import { presentPosition } from './present-position';
import type { PositionBind } from './present-position';

// The typed t accepts catalog keys only; the presenter passes each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;
const ctx = {
  locale: 'en',
  now: new FakeClock('2026-11-15T17:00:00.000Z').now(),
  personName: 'Carol Wynn',
};

const onToggle = vi.fn<() => void>();
const onOpenLink = vi.fn<(url: string) => void>();

function bind(over: Partial<PositionBind> = {}): PositionBind {
  return { open: false, onToggle, onOpenLink, testID: 'office.position-0-rent-housing', ...over };
}

type Basis = { votes: number; bills: number; statements: number };

const BASIS: Basis = { votes: 6, bills: 0, statements: 2 };
const WORDS = 'Rents here have outrun paychecks for a decade.';
// What the fixed rule says of the invented record: the count, the newest vote, the person's words.
const RULE_TEXT =
  'Carol Wynn has 6 recorded votes on Housing costs. Voted yes on Fixture Ord. 2026-14, "A fixture ordinance", on January 8, 2026. Has said: "Rents here have outrun paychecks for a decade." (example.test, October 1, 2026).';

/** The one view the mapper makes of an entry. */
function viewOf(position: Parameters<typeof positionsOf>[0]): PositionView {
  const [view] = positionsOf(position, []) ?? [];
  if (view === undefined) {
    throw new Error('the entry has something to summarize');
  }
  return view;
}

function template(basis: Basis = BASIS, quote: string | null = WORDS): PositionView {
  return viewOf([
    fixturePositionTemplate({
      slug: 'carol-wynn',
      issueId: 'rent-housing',
      topicName: 'Housing costs',
      quote,
      basis,
    }),
  ]);
}

function model(sentence: string, basis: Basis = BASIS, quote: string | null = WORDS): PositionView {
  return viewOf([
    fixturePositionModel({
      slug: 'carol-wynn',
      issueId: 'rent-housing',
      topicName: 'Housing costs',
      sentence,
      quote,
      basis,
    }),
  ]);
}

describe('presentPosition', () => {
  it('model text is drawn as sent', () => {
    // Odd spacing, a catalog-looking token and a long sentence: nothing is trimmed, read or cut.
    const sent = `  Backed {{count}} rent measures;  office:winPath.record.vote ${'and more '.repeat(30)}`;
    const props = presentPosition(model(sent), null, t, ctx, bind());
    expect(props.text).toBe(sent);
    expect(props.provenance).toBe('Summarized by an AI model from the record. Medium confidence.');
    // Several sentences keep their order, one space between them.
    const view = model('First.');
    const two: PositionView = {
      ...view,
      summary:
        view.summary === null
          ? null
          : {
              ...view.summary,
              sentences: [
                { text: 'First.', cites: [] },
                { text: 'Second.', cites: [] },
              ],
            },
    };
    expect(presentPosition(two, null, t, ctx, bind()).text).toBe('First. Second.');
  });

  it('a template line is rendered from the catalog', () => {
    const props = presentPosition(template(), null, t, ctx, bind());
    expect(props.text).toBe(RULE_TEXT);
    expect(props.provenance).toBe('Written from the record by a fixed rule.');
    // The issue takes the neutral topic name the API sends, and the issue's own tile.
    expect(props.issue).toEqual({ name: 'Housing costs', tile: { issueId: 'rent-housing' } });
    // A page that has a name of its own for the issue gives it.
    expect(presentPosition(template(), { name: 'Rent' }, t, ctx, bind()).issue.name).toBe('Rent');
    // With no vote and no words, the count alone.
    expect(
      presentPosition(template({ votes: 0, bills: 2, statements: 0 }, null), null, t, ctx, bind())
        .text,
    ).toBe('Carol Wynn has 2 recorded votes on Housing costs.');
  });

  it('the only difference is the provenance', () => {
    const byRule = presentPosition(template(), null, t, ctx, bind());
    const byModel = presentPosition(model(RULE_TEXT), null, t, ctx, bind());
    expect(byModel.provenance).not.toBe(byRule.provenance);
    expect({ ...byModel, provenance: '' }).toEqual({ ...byRule, provenance: '' });
    expect(Object.keys(byModel).sort()).toEqual(Object.keys(byRule).sort());
  });

  it('basis counts with plurals', () => {
    const basisOf = (basis: Basis): string =>
      presentPosition(template(basis), null, t, ctx, bind()).basis;
    expect(basisOf({ votes: 6, bills: 0, statements: 2 })).toBe(
      'Based on 6 votes and 2 statements.',
    );
    expect(basisOf({ votes: 1, bills: 1, statements: 1 })).toBe(
      'Based on 1 vote, 1 bill, and 1 statement.',
    );
    expect(basisOf({ votes: 1204, bills: 3, statements: 0 })).toBe(
      'Based on 1,204 votes and 3 bills.',
    );
    expect(basisOf({ votes: 0, bills: 0, statements: 1 })).toBe('Based on 1 statement.');
    // Nothing counted: no line, never "0 votes".
    expect(basisOf({ votes: 0, bills: 0, statements: 0 })).toBe('');
  });

  it('quotes carry what they are, their date where it is known, and their page', () => {
    const props = presentPosition(template(), null, t, ctx, bind({ open: true }));
    expect(props.quotes).toEqual([
      {
        text: WORDS,
        meta: 'Statement, Oct 1, 2026',
        url: 'https://example.test/fixture-words/carol-wynn',
        host: 'example.test',
      },
    ]);
    expect(props.open).toBe(true);
    // A quote the facts do not date says what it is and no more.
    const view = model('A fixture sentence.');
    const undated: PositionView = {
      ...view,
      quotes: [{ text: 'Other words.', sourceUrl: 'https://wrencounty.example/board/minutes' }],
    };
    expect(presentPosition(undated, null, t, ctx, bind()).quotes).toEqual([
      {
        text: 'Other words.',
        meta: 'Statement',
        url: 'https://wrencounty.example/board/minutes',
        host: 'wrencounty.example',
      },
    ]);
    // A quote whose page is not https is never shown without its source.
    const unsafe: PositionView = {
      ...view,
      quotes: [{ text: 'Other words.', sourceUrl: 'http://wrencounty.example/minutes' }],
    };
    const none = presentPosition(unsafe, null, t, ctx, bind({ open: true }));
    expect(none.quotes).toEqual([]);
    // With nothing to open, the summary stays closed.
    expect(none.open).toBe(false);
  });

  it('binds the page’s handlers and id', () => {
    const props = presentPosition(template(), null, t, ctx, bind());
    expect(props.onToggle).toBe(onToggle);
    expect(props.onOpenLink).toBe(onOpenLink);
    expect(props.testID).toBe('office.position-0-rent-housing');
    expect(props.open).toBe(false);
  });
});
