// PIPE-money-categories, the committees' categories (R3): filed codes decide, else only a reviewed
// decision; a person's committees breakdown from its `direct` rows. Every committee is made up.
import { beforeAll, describe, expect, it } from 'vitest';
import { loadCategoryFiles } from '../../lib/data-files-categories.ts';
import type { CategoryFiles } from '../../lib/data-files-categories.ts';
import {
  CAMPAIGN_A,
  PAC_NONCONNECTED,
  PAC_PARTY,
  PAC_SSF,
  directRow,
  giverEntities,
} from './__fixtures__/build/zz-build.fixtures.ts';
import { committeeCategory, committeeCells, reviewedDecisions } from './committees.ts';
import { schemeIndex } from './state.ts';
import type { SchemeIndex } from './state.ts';

let files: CategoryFiles;
let scheme: SchemeIndex;

beforeAll(async () => {
  files = await loadCategoryFiles();
  scheme = schemeIndex(files);
});

const entities = () => new Map(giverEntities().map((entity) => [entity.source_key, entity]));

/** The category files with the committee decisions given. */
function withDecisions(reviewedOn: string | null): CategoryFiles {
  return {
    ...files,
    committees: {
      reviewed_on: reviewedOn,
      decisions: [
        {
          entity: `fec:${PAC_SSF}`,
          code: 'naics-31-33',
          basis: 'connected_org',
          quote: 'Widget Company',
          decided_on: '2026-12-14',
        },
      ],
    },
  };
}

describe('committeeCategory', () => {
  it('type X is ig-party with no review', () => {
    const party = entities().get(`fec:${PAC_PARTY}`);
    expect(committeeCategory(`fec:${PAC_PARTY}`, party, new Map(), scheme)).toEqual({
      code: 'ig-party',
      method: 'filed_code',
    });
  });

  it('a corporate SSF is not classified until reviewed', () => {
    const ssf = entities().get(`fec:${PAC_SSF}`);
    expect(committeeCategory(`fec:${PAC_SSF}`, ssf, new Map(), scheme)).toBeNull();
  });

  it('a reviewed decision classifies it', () => {
    const ssf = entities().get(`fec:${PAC_SSF}`);
    const decisions = reviewedDecisions(withDecisions('2026-12-14'));
    expect(committeeCategory(`fec:${PAC_SSF}`, ssf, decisions, scheme)).toEqual({
      code: 'naics-31-33',
      method: 'review',
    });
  });

  it('an unreviewed file (reviewed_on null) is ignored', () => {
    const decisions = reviewedDecisions(withDecisions(null));
    expect(decisions.size).toBe(0);
    const ssf = entities().get(`fec:${PAC_SSF}`);
    expect(committeeCategory(`fec:${PAC_SSF}`, ssf, decisions, scheme)).toBeNull();
  });

  it('a filed code wins over a reviewed decision and a status is never a committee category', () => {
    const party = entities().get(`fec:${PAC_PARTY}`);
    const decisions = new Map([
      [`fec:${PAC_PARTY}`, 'naics-52'],
      [`fec:${PAC_SSF}`, 'st-retired'],
    ]);
    expect(committeeCategory(`fec:${PAC_PARTY}`, party, decisions, scheme)?.code).toBe('ig-party');
    const ssf = entities().get(`fec:${PAC_SSF}`);
    expect(committeeCategory(`fec:${PAC_SSF}`, ssf, decisions, scheme)).toBeNull();
  });

  it('a giver with no entity row is not classified', () => {
    expect(committeeCategory('fec:C99999399', undefined, new Map(), scheme)).toBeNull();
  });
});

describe('committeeCells', () => {
  it('sums every direct row by its giver category, the rest not classified, each bound five', () => {
    const rows = [
      directRow(PAC_PARTY, CAMPAIGN_A, 300_000),
      directRow(PAC_NONCONNECTED, CAMPAIGN_A, 50_000),
      directRow(PAC_SSF, CAMPAIGN_A, 20_000),
      // Below the display floor: still in the base.
      directRow(PAC_SSF, CAMPAIGN_A, 1_000, { source_key: 'fec:2026:x:small:direct' }),
    ];
    const result = committeeCells(rows, entities(), new Map(), scheme);
    expect(result.cells).not.toBe('negative');
    const cells = result.cells === 'negative' ? null : result.cells;
    expect(cells?.baseCents).toBe(371_000);
    expect(cells?.cells.map((cell) => [cell.code, cell.cents, cell.bound])).toEqual([
      ['ig-party', 300_000, 5],
      ['ig-nonconnected', 50_000, 5],
    ]);
    expect(cells?.notClassified).toEqual({ cents: 21_000, bound: 5 });
    expect(result.methodCents).toEqual({ filed_code: 350_000, review: 0, none: 21_000 });
    expect(result.kindCents).toEqual({
      industry: 0,
      interest_group: 350_000,
      status: 0,
      none: 21_000,
    });
  });

  it('a category summing below zero gives no cells', () => {
    const rows = [directRow(PAC_PARTY, CAMPAIGN_A, -5_000)];
    expect(committeeCells(rows, entities(), new Map(), scheme).cells).toBe('negative');
  });

  it('no rows give no cells', () => {
    expect(committeeCells([], entities(), new Map(), scheme).cells).toBeNull();
  });
});
