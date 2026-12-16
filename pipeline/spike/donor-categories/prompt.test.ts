import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repoRoot } from '../../lib/paths.ts';
import { loadDraftRules } from './measure.ts';
import {
  SPIKE_ITEMS_PER_REQUEST,
  buildSpikeRequests,
  parseSpikeAnswer,
  quoteGrounds,
  schemeLines,
  spikeFixedBlock,
} from './prompt.ts';
import type { SpikeText } from './prompt.ts';

const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'spike',
  'donor-categories',
  '__fixtures__',
  'measure',
  'zz-indiv-donors.txt',
);

/** The fixture's employer and occupation cells as items, the way the cost part sends them. */
async function fixtureTexts(): Promise<{ texts: SpikeText[]; rows: string[][] }> {
  const rows = (await readFile(FIXTURE, 'utf8'))
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => line.split('|'));
  const texts: SpikeText[] = [];
  for (const row of rows) {
    texts.push({ field: 'employer', text: row[11] ?? '' });
    texts.push({ field: 'occupation', text: row[12] ?? '' });
  }
  return { texts, rows };
}

function many(count: number): SpikeText[] {
  return Array.from({ length: count }, (_, i) => ({
    field: i % 3 === 0 ? 'occupation' : 'employer',
    text: `FIXTURE EMPLOYER ${String(i)}`,
  }));
}

describe('the spike prompt', () => {
  it('a request holds at most 100 items', async () => {
    const lines = schemeLines(await loadDraftRules());
    const requests = buildSpikeRequests(many(250), lines, { cache: false });
    expect(requests.map((request) => request.items.length)).toEqual([100, 100, 50]);
    expect(SPIKE_ITEMS_PER_REQUEST).toBe(100);
    for (const request of requests) {
      expect(request.items.map((item) => item.n)).toEqual(
        Array.from({ length: request.items.length }, (_, i) => i + 1),
      );
      expect(request.customId).toMatch(/^D[0-9a-f]{40}U$/);
      expect(request.request.thinking).toBe('disabled');
      expect(request.request.maxTokens).toBe(4_000);
    }
  });

  it('employer and occupation are never in one item', async () => {
    const lines = schemeLines(await loadDraftRules());
    const { texts } = await fixtureTexts();
    const [request] = buildSpikeRequests(texts, lines, { cache: false });
    for (const item of request?.items ?? []) {
      expect(Object.keys(item).sort()).toEqual(['field', 'n', 'text']);
    }
    const userText =
      request?.request.content.map((block) => (block.type === 'text' ? block.text : '')).join('') ??
      '';
    for (const match of userText.matchAll(/<item [^>]*>([^<]*)<\/item>/g)) {
      const inner = match[1] ?? '';
      expect(inner.includes('EMPLOYER') && inner.includes('OCCUPATION')).toBe(false);
    }
  });

  it('no item carries a name, amount, date or committee', async () => {
    const lines = schemeLines(await loadDraftRules());
    const { texts, rows } = await fixtureTexts();
    const serialised = JSON.stringify(buildSpikeRequests(texts, lines, { cache: true }));
    for (const row of rows) {
      for (const at of [0, 7, 8, 10, 13, 14, 16, 20]) {
        const value = row[at] ?? '';
        if (value !== '') expect(serialised).not.toContain(value);
      }
    }
    expect(serialised).not.toMatch(/fixture person/i);
  });

  it('the fixed block lists every industry and interest group and no status, and is shared', async () => {
    const rules = await loadDraftRules();
    const lines = schemeLines(rules);
    const block = spikeFixedBlock(lines);
    for (const category of rules.categories) {
      expect(block.includes(`${category.code}: `)).toBe(category.kind !== 'status');
    }
    const [a, b] = buildSpikeRequests(many(200), lines, { cache: true });
    expect(a?.request.system).toBe(b?.request.system);
    expect(a?.request.cacheSystem).toBe(true);
  });

  it('reads answers only for the items sent and codes of the scheme', () => {
    const items = [
      { n: 1, field: 'employer', text: 'FIXTURE EMPLOYER 1 LAW FIRM' },
      { n: 2, field: 'occupation', text: 'FIXTURE OCCUPATION 2' },
    ] as const;
    const codes = new Set(['naics-5411']);
    const ok = JSON.stringify({
      items: [
        { n: 1, code: 'naics-5411', quote: 'LAW FIRM' },
        { n: 2, code: 'none', quote: '' },
      ],
    });
    expect(parseSpikeAnswer(ok, items, codes)).toHaveLength(2);
    expect(parseSpikeAnswer(ok.replace('"n":2', '"n":3'), items, codes)).toBeNull();
    expect(parseSpikeAnswer(ok.replace('"n":2', '"n":1'), items, codes)).toBeNull();
    expect(parseSpikeAnswer(ok.replace('naics-5411', 'naics-99'), items, codes)).toBeNull();
    expect(parseSpikeAnswer('not json', items, codes)).toBeNull();
  });

  it('a quote grounds only in the words of its own item', () => {
    const stop = new Set(['THE', 'AND', 'INC']);
    expect(quoteGrounds('law firm', 'FIXTURE EMPLOYER 1 LAW FIRM', stop)).toBe(true);
    expect(quoteGrounds('hospital', 'FIXTURE EMPLOYER 1 LAW FIRM', stop)).toBe(false);
    expect(quoteGrounds('1', 'FIXTURE EMPLOYER 1 LAW FIRM', stop)).toBe(false);
    expect(quoteGrounds('the and', 'THE AND', stop)).toBe(false);
  });
});
