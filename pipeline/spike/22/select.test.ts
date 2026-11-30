import { describe, expect, it } from 'vitest';
import type { ScreenKeywordsFile } from '../../lib/data-files-records.ts';
import {
  congressIdentifier,
  dumpMonthOf,
  keywordIssues,
  planHalves,
  washingtonTexts,
} from './select.ts';
import type { WashingtonExtract } from '../../sources/openstates-dump/washington.ts';

const KEYWORDS: ScreenKeywordsFile = [
  { issue: 'defund-israel', keywords: ['\\bIsrael\\b'], negatives: ['\\bantisemitism\\b'] },
  { issue: 'climate', keywords: ['\\bemissions?\\b'], negatives: [] },
];

describe('the keyword screen', () => {
  it('a hit needs a keyword and no negative of that issue', () => {
    const m = (title: string, subjects: string[] = [], abstract: string | null = null) =>
      keywordIssues(KEYWORDS, { title, subjects, abstract });
    expect(m('Fixture act on aid to Israel')).toEqual(['defund-israel']);
    expect(m('Fixture resolution on antisemitism and Israel')).toEqual([]);
    expect(m('Fixture act', ['Emissions'])).toEqual(['climate']);
    expect(m('Fixture act', [], 'Fixture abstract on ISRAEL and emission limits')).toEqual([
      'defund-israel',
      'climate',
    ]);
    expect(m('Fixture act', [], 'Israel')).toEqual(['defund-israel']);
    // A negative of one issue does not hold another back.
    expect(m('Fixture antisemitism act on emissions')).toEqual(['climate']);
  });
});

describe('the select helpers', () => {
  it('names a Congress measure without its Congress', () => {
    expect(congressIdentifier('congress:118:hr:6126')).toBe('H.R. 6126');
    expect(congressIdentifier('congress:119:sjres:98')).toBe('S.J.Res. 98');
  });

  it('reads the dump month of a text URL', () => {
    expect(dumpMonthOf('https://data.openstates.org/postgres/monthly/2026-11-public.pgdump')).toBe(
      '2026-11',
    );
    expect(dumpMonthOf('https://www.govinfo.gov/x.xml')).toBeNull();
  });

  it('splits the version keys into two seeded halves of 150', () => {
    const keys = Array.from({ length: 300 }, (_, i) => `congress:119:hr:${String(i + 1)}@eh`);
    const halves = planHalves(keys);
    expect(halves.one).toHaveLength(150);
    expect(halves.two).toHaveLength(150);
    expect(new Set([...halves.one, ...halves.two]).size).toBe(300);
    expect(planHalves([...keys].reverse())).toEqual(halves);
  });

  it("takes a bill's longest abstract and longest text", () => {
    const tables = {
      opencivicdata_billabstract: [
        { id: '1', bill_id: 'b', abstract: 'Short' },
        { id: '2', bill_id: 'b', abstract: 'A longer abstract' },
        { id: '3', bill_id: 'c', abstract: 'Other bill' },
      ],
      opencivicdata_searchablebill: [{ id: '1', bill_id: 'b', raw_text: '' }],
    } as unknown as WashingtonExtract['tables'];
    expect(washingtonTexts(tables, 'b')).toEqual({ abstract: 'A longer abstract', rawText: null });
    expect(washingtonTexts(tables, 'z')).toEqual({ abstract: null, rawText: null });
  });
});
