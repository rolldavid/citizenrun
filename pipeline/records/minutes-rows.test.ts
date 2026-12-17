import { describe, expect, it } from 'vitest';
import {
  AGREED_TEXT,
  DOCUMENT_URL,
  OPTIONS,
  answer,
  item,
} from './__fixtures__/minutes/zz-minutes.ts';
import { assembleMinutes } from './minutes-assemble.ts';
import type { AssembledItem } from './minutes-assemble.ts';
import { buildMinutesBodyRows } from './minutes-rows.ts';

function agreed(): AssembledItem {
  const pass = answer([item()]);
  const [kept] = assembleMinutes(AGREED_TEXT, pass, pass, OPTIONS).items;
  if (!kept) throw new Error('missing fixture item');
  return kept;
}

function rows(...items: AssembledItem[]) {
  return buildMinutesBodyRows({
    bodyKey: 'legistar:minutes-fixture-town-zz-city-council',
    scope: 'ZZ',
    units: [{ textSha256: '1'.repeat(64), documentUrl: DOCUMENT_URL, items }],
    holders: [],
    aliases: null,
    salience: [],
    checkedAt: '2026-03-01T12:00:00.000Z',
    today: OPTIONS.today,
  });
}

describe('the display fields of a minutes item', () => {
  it('cleans display labels without rewriting the vote sentence or the version evidence', () => {
    const original = agreed();
    const title = 'Fixture\r\nroad\tcontract\u007frenewal';
    const sourceQuote = original.sourceQuote.replace(' Nays:', '\nNays:');
    const paragraph = original.paragraph.replace(original.title, title);
    const out = rows({
      ...original,
      title,
      titleWhole: title,
      paragraph,
      sourceQuote,
      itemLabel: '5\tA',
      motionQuote: 'Motion to\napprove',
      outcomeQuote: 'Motion\rcarried 3-1.',
    });
    expect(out.counts['title_cleaned']).toBe(1);
    expect(out.measures[0]).toMatchObject({
      title: 'Fixture road contract renewal',
      identifier: '5 A',
    });
    expect(out.rollCalls[0]).toMatchObject({
      measure_title: 'Fixture road contract renewal',
      roll_number: '5 A',
      motion_text: 'Motion to approve',
      question: 'Motion to approve',
      result: 'Motion carried 3-1.',
      source_quote: sourceQuote,
      yes_count: 3,
      no_count: 1,
    });
    expect(out.texts).toContain(paragraph);
  });

  it('drops an unusable item before writing any of its rows and keeps other items intact', () => {
    const original = agreed();
    const intact = rows(original);
    const result = rows({ ...original, ordinal: 2, title: '\u0000\r\t\u007f' }, original);
    expect(result).toEqual({
      ...intact,
      counts: { ...intact.counts, dropped_empty_display_text: 1 },
    });
  });

  it('does not split surrogate pairs at the bundle title limit', () => {
    const title = 'a'.repeat(1999) + '\u{1f33f}';
    const out = rows({ ...agreed(), title });
    expect(out.measures[0]?.title).toBe('a'.repeat(1999));
    expect(out.rollCalls[0]?.measure_title).toBe(out.measures[0]?.title);
  });
});
