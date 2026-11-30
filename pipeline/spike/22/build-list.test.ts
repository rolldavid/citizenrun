// The pure cores of the list build on made-up populations; no fetch.
import { describe, expect, it } from 'vitest';
import type { RollCallFacts } from '../../records/select.ts';
import {
  AppendixNotFound,
  FamiliesOverCount,
  drawCongress,
  drawWashington,
  familyCandidates,
  washingtonEntries,
  washingtonVersionBasis,
} from './build-list.ts';
import { washingtonVersionCode } from './select.ts';
import type { CongressMeasure, FamilyVerdict, WashingtonBill } from './build-list.ts';
import type { WalkAssertion } from './walk-expected.ts';
import { WALKED } from './walk-expected.ts';

function fact(
  measureKey: string,
  n: number,
  overrides: Partial<RollCallFacts> = {},
): RollCallFacts {
  return {
    key: `house:119:1:${String(n)}`,
    measureKey,
    body: 'us-house',
    date: `2025-0${String((n % 9) + 1)}-10`,
    question: 'On Passage',
    kind: 'passage',
    yesRelation: 'for_measure',
    fastTrackStatute: null,
    ruleId: 'house-passage',
    yes: 220,
    no: 200,
    contest: 'contested',
    isDecidingVote: true,
    twoDecidingKinds: false,
    versionCode: 'eh',
    storedReason: null,
    bodyPassed: true,
    ...overrides,
  };
}

function measure(n: number, overrides: Partial<CongressMeasure> = {}): CongressMeasure {
  const key = `congress:119:hr:${String(n)}`;
  return {
    measureKey: key,
    title: `Fixture measure ${String(n)}`,
    facts: [fact(key, n)],
    versions: [{ code: 'eh', date: '2025-01-01', label: 'Engrossed in House' }],
    voteDescs: [],
    ...overrides,
  };
}

const APPENDIX: WalkAssertion = {
  ...(WALKED.find((row) => row.id === 'hjres35') as WalkAssertion),
  measureKey: 'congress:119:hr:1',
  date: '2025-02-10',
};

const textUrl = (key: string, code: string) =>
  `https://www.govinfo.gov/fixture/${key.split(':').join('-')}-${code}.xml`;

function population(count: number): CongressMeasure[] {
  return Array.from({ length: count }, (_, i) => measure(i + 1));
}

describe('drawCongress', () => {
  it('the appendix measures come first, then the families, then the draw', () => {
    const measures = population(40);
    const israel = measure(500, {
      title: 'Fixture Israel Security Act',
      facts: [fact('congress:119:hr:500', 500, { isDecidingVote: false })],
    });
    const war = measure(600, { voteDescs: ['Fixture War Powers resolution'] });
    const dropped = measure(700, { title: 'Fixture resolution on Israel' });
    const all = [...measures, israel, war, dropped];
    const candidates = familyCandidates(all, {
      israelExamples: new Set(),
      warPowersExamples: new Set(),
      warPowersPatterns: [],
    });
    expect(candidates.map((c) => c.measureKey)).toEqual([
      'congress:119:hr:500',
      'congress:119:hr:600',
      'congress:119:hr:700',
    ]);
    const review: Record<string, FamilyVerdict> = {
      'congress:119:hr:500': 'israel_family',
      'congress:119:hr:600': 'war_powers_family',
      'congress:119:hr:700': 'drop',
    };
    const draw = drawCongress({
      measures: all,
      candidates,
      review,
      walked: [APPENDIX],
      count: 10,
      textUrl,
    });
    expect(draw.unreviewed).toEqual([]);
    expect(draw.entries.map((e) => e.reason)).toEqual([
      'appendix',
      'israel_family',
      'war_powers_family',
      ...Array.from({ length: 7 }, () => 'random'),
    ]);
    expect(draw.entries[0]).toMatchObject({
      measure_key: 'congress:119:hr:1',
      version_key: 'congress:119:hr:1@eh',
      roll_calls: ['house:119:1:1'],
    });
    expect(draw.entries.some((e) => e.measure_key === 'congress:119:hr:700')).toBe(false);
    // A family measure with no deciding roll call takes its last listed roll call's version.
    expect(draw.entries[1]?.version_key).toBe('congress:119:hr:500@eh');
  });

  it('unreviewed candidates stop the draw before it starts', () => {
    const all = [...population(5), measure(500, { title: 'Fixture Israel act' })];
    const candidates = familyCandidates(all, {
      israelExamples: new Set(),
      warPowersExamples: new Set(),
      warPowersPatterns: [],
    });
    const draw = drawCongress({
      measures: all,
      candidates,
      review: {},
      walked: [APPENDIX],
      count: 5,
      textUrl,
    });
    expect(draw.unreviewed).toEqual(['congress:119:hr:500']);
    expect(draw.entries.map((e) => e.reason)).toEqual(['appendix']);
  });

  it('the draw fills to the count and skips no_version', () => {
    const noVersion = population(30).map((m, i) =>
      i % 3 === 0 ? { ...m, facts: m.facts.map((f) => ({ ...f, versionCode: null })) } : m,
    );
    const unanimous = measure(900, {
      facts: [fact('congress:119:hr:900', 900, { contest: 'unanimous', yes: 400, no: 0 })],
    });
    const draw = drawCongress({
      measures: [...noVersion, unanimous],
      candidates: [],
      review: {},
      walked: [APPENDIX],
      count: 15,
      textUrl,
    });
    expect(draw.entries).toHaveLength(15);
    expect(draw.skippedNoVersion).toBeGreaterThan(0);
    for (const entry of draw.entries) {
      expect(entry.version_key.endsWith('@eh')).toBe(true);
      expect(entry.measure_key).not.toBe('congress:119:hr:900');
    }
  });

  it('families over the count stop the build', () => {
    const families = Array.from({ length: 6 }, (_, i) =>
      measure(100 + i, { title: 'Fixture Israel aid act' }),
    );
    const all = [...population(3), ...families];
    const candidates = familyCandidates(all, {
      israelExamples: new Set(),
      warPowersExamples: new Set(),
      warPowersPatterns: [],
    });
    const review = Object.fromEntries(
      candidates.map((c) => [c.measureKey, 'israel_family' as const]),
    );
    expect(() =>
      drawCongress({ measures: all, candidates, review, walked: [APPENDIX], count: 5, textUrl }),
    ).toThrow(FamiliesOverCount);
  });

  it('a walked roll call not in the facts stops the build', () => {
    expect(() =>
      drawCongress({
        measures: population(3),
        candidates: [],
        review: {},
        walked: [{ ...APPENDIX, date: '2024-01-01' }],
        count: 3,
        textUrl,
      }),
    ).toThrow(AppendixNotFound);
  });

  it('the same inputs give the same list', () => {
    const all = population(60);
    const one = drawCongress({
      measures: all,
      candidates: [],
      review: {},
      walked: [APPENDIX],
      count: 20,
      textUrl,
    });
    const two = drawCongress({
      measures: [...all].reverse(),
      candidates: [],
      review: {},
      walked: [APPENDIX],
      count: 20,
      textUrl,
    });
    expect(two.entries).toEqual(one.entries);
  });
});

function bill(n: number, overrides: Partial<WashingtonBill> = {}): WashingtonBill {
  const id = `ocd-bill/00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const key = `openstates:${id}`;
  return {
    measureKey: key,
    billId: id,
    identifier: `HB ${String(n)}`,
    session: '2025-2026',
    facts: [
      fact(key, n, {
        key: `openstates:ocd-vote/00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
        body: 'wa-house',
      }),
    ],
    hasDatedVersion: true,
    versionCount: 1,
    ...overrides,
  };
}

describe('drawWashington', () => {
  const appendix = bill(1110, { identifier: 'HB 1110', session: '2023-2024' });

  it('Washington takes E2SHB 1110 and 149 drawn', () => {
    const bills = [...Array.from({ length: 300 }, (_, i) => bill(i + 1)), appendix].filter(
      (b, i, all) => all.findIndex((x) => x.measureKey === b.measureKey) === i,
    );
    const lopsided = bill(5000, {
      facts: [{ ...(bill(5000).facts[0] as RollCallFacts), contest: 'lopsided' }],
    });
    const undated = Array.from({ length: 20 }, (_, i) =>
      bill(6000 + i, { hasDatedVersion: false, versionCount: 0 }),
    );
    const draw = drawWashington({
      bills: [...bills, lopsided, ...undated],
      appendixKey: appendix.measureKey,
      count: 150,
    });
    expect(draw.drawn).toHaveLength(150);
    expect(draw.drawn[0]?.measureKey).toBe(appendix.measureKey);
    expect(new Set(draw.drawn.map((b) => b.measureKey)).size).toBe(150);
    expect(draw.drawn.some((b) => b.measureKey === lopsided.measureKey)).toBe(false);
    expect(draw.drawn.slice(1).every((b) => washingtonVersionBasis(b) === 'dated')).toBe(true);
    const codes = new Map(draw.drawn.map((b) => [b.measureKey, 'title']));
    const entries = washingtonEntries(
      draw.drawn,
      codes,
      appendix.measureKey,
      'https://data.openstates.org/postgres/monthly/2026-11-public.pgdump',
    );
    expect(entries[0]).toMatchObject({
      reason: 'appendix',
      version_key: `${appendix.measureKey}@title`,
    });
    expect(entries.slice(1).every((e) => e.reason === 'random')).toBe(true);
  });

  it('an undated bill is drawn on its last version and a bill with no version is replaced', () => {
    const undated = Array.from({ length: 100 }, (_, i) =>
      bill(i + 1, { hasDatedVersion: false, versionCount: 2 }),
    );
    const none = Array.from({ length: 100 }, (_, i) =>
      bill(1000 + i, { hasDatedVersion: false, versionCount: 0 }),
    );
    const dated = Array.from({ length: 100 }, (_, i) => bill(2000 + i));
    const draw = drawWashington({
      bills: [appendix, ...undated, ...none, ...dated],
      appendixKey: appendix.measureKey,
      count: 150,
    });
    expect(draw.drawn).toHaveLength(150);
    expect(draw.population).toBe(300);
    expect(draw.drawn.some((b) => b.versionCount === 0)).toBe(false);
    expect(draw.skippedNoVersion).toBeGreaterThan(0);
    expect(draw.undatedLast).toBe(
      draw.drawn.filter((b) => washingtonVersionBasis(b) === 'undated_last').length,
    );
    expect(draw.undatedLast).toBeGreaterThan(0);
    expect(washingtonVersionBasis(undated[0] as WashingtonBill)).toBe('undated_last');
    expect(washingtonVersionBasis(none[0] as WashingtonBill)).toBeNull();
    expect(washingtonVersionBasis(dated[0] as WashingtonBill)).toBe('dated');
  });

  it('the same bills in another order give the same draw', () => {
    const bills = [appendix, ...Array.from({ length: 200 }, (_, i) => bill(i + 1))];
    const one = drawWashington({ bills, appendixKey: appendix.measureKey, count: 150 });
    const two = drawWashington({
      bills: [...bills].reverse(),
      appendixKey: appendix.measureKey,
      count: 150,
    });
    expect(two.drawn.map((b) => b.measureKey)).toEqual(one.drawn.map((b) => b.measureKey));
  });

  it('a version code is the text hash, else the abstract hash, else title', () => {
    expect(
      washingtonVersionCode({ rawText: 'Fixture text', abstract: 'Fixture abstract' }),
    ).toMatch(/^t[0-9a-f]{12}$/);
    expect(washingtonVersionCode({ rawText: null, abstract: 'Fixture abstract' })).toMatch(
      /^t[0-9a-f]{12}$/,
    );
    expect(washingtonVersionCode({ rawText: null, abstract: null })).toBe('title');
    expect(washingtonVersionCode({ rawText: 'x', abstract: null })).toBe(
      washingtonVersionCode({ rawText: null, abstract: 'x' }),
    );
  });
});
