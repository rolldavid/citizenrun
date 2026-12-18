import { describe, expect, it } from 'vitest';
import { playbook } from './playbook.ts';
import { rotateMethods, routeFor } from './schedule.ts';

describe('collection routing', () => {
  it('distinguishes collection workflows from subsequent use of their output', () => {
    expect(routeFor('roster-page')).toBe('pipeline-crawl');
    expect(routeFor('body-page')).toBe('pipeline-crawl-daily');
    expect(routeFor('scheduled-races')).toBe('pipeline-snapshots');
    expect(routeFor('district-roster')).toBe('pipeline-local');
    expect(routeFor('pay-schedule')).toBe('pipeline-base');
    expect(routeFor('roll-call')).toBe('pipeline-records');
    expect(routeFor('finance-report')).toBe('pipeline-money');
    expect(routeFor('candidate-register')).toBe('pipeline-filings');
    expect(routeFor('certified-results')).toBe('pipeline-results');
    for (const method of [
      'scope-review',
      'issue-review',
      'precinct-map',
      'party-rules',
      'unknown',
      'constructor',
    ]) {
      expect(routeFor(method)).toBe('source-review');
    }
  });

  it('gives each roster source two editions and never mutates the ranked input', () => {
    const methods = Object.freeze(['state-directory', 'roster-page', 'body-page', 'seat-register']);
    for (const n of [0, 1, 6, 2.5, Infinity]) {
      expect(rotateMethods(methods, n)).toEqual(methods);
    }
    for (const n of [2, 3]) {
      expect(rotateMethods(methods, n)).toEqual([
        'roster-page',
        'body-page',
        'state-directory',
        'seat-register',
      ]);
    }
    expect(rotateMethods(methods, 4)[0]).toBe('body-page');
    expect(rotateMethods([], 4)).toEqual([]);
  });

  it('only swaps comparable sources at the head', () => {
    for (const [a, b] of [
      ['candidate-guide', 'filing-notice'],
      ['statute', 'charter'],
      ['pay-schedule', 'salary-ordinance'],
      ['roster-page', 'body-page'],
    ] as const) {
      expect(rotateMethods([a, b, 'scope-review'], 2)).toEqual([b, a, 'scope-review']);
      expect(rotateMethods([a, 'scope-review', b], 2)).toEqual([a, 'scope-review', b]);
    }
  });

  it('retains geographic, identity and verification prerequisites', () => {
    const base = {
      state: 'WA',
      unit: 'party:WA:53011:democratic',
      district: null,
      type: 'party-precinct-committee',
      field: 'sourcedRoster',
    };
    for (const change of [
      {},
      { district: 'tiger:vtd:53011000001' },
      { type: 'school-board' },
      { state: 'DC', type: 'city-council' },
      { field: 'winnerLink' },
      { field: 'issueLinked' },
      { field: 'licensedPhoto' },
    ]) {
      const { methods } = playbook({ ...base, ...change });
      expect(rotateMethods(methods, 2)).toEqual(methods);
    }
  });
});
