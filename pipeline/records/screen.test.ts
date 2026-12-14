// PIPE-issue-screen: the keyword rules, the model screen's blocks, the union and its measurement.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { loadIssues } from '../lib/data-files.ts';
import { loadScreenKeywords } from '../lib/data-files-records.ts';
import type { RecordsBodyEntry, ScreenKeywordsFile } from '../lib/data-files-records.ts';
import {
  keywordScreen,
  modelFlags,
  screenApplies,
  screenBlocks,
  screenMeasurement,
  screenUnion,
} from './screen.ts';
import type { ScreenMeasure } from './screen.ts';

const RULES: ScreenKeywordsFile = [
  {
    issue: 'rent-housing',
    keywords: ['\\b(rent|rents|rental|tenants?)\\b', '\\bevict(ion|ions|ed)?\\b'],
    negatives: ['\\bantisemiti\\w*', '\\bcensur\\w*'],
  },
  {
    issue: 'defund-israel',
    keywords: ['\\bIsrael\\b'],
    negatives: ['\\bantisemiti\\w*'],
  },
];

function measure(n: number, overrides: Partial<ScreenMeasure> = {}): ScreenMeasure {
  return {
    measureKey: `openstates:ocd-bill/00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    body: 'wa-house',
    identifier: `HB ${String(1000 + n)}`,
    title: `Concerning fixture matter ${String(n)}`,
    subjects: [],
    abstract: null,
    text: null,
    lastVoteOn: '2026-03-01',
    ...overrides,
  };
}

function body(overrides: Partial<RecordsBodyEntry>): RecordsBodyEntry {
  return {
    key: 'wa-house',
    name: 'Fixture chamber',
    tier: 'state',
    scope: 'WA',
    state: 'WA',
    office_type_ids: ['state-representative'],
    jurisdiction: null,
    legistar_client: null,
    source: 'openstates',
    screen: 'on',
    clerk_contact_url: null,
    coverage: 'votes',
    coverage_reason: null,
    stage_target: 'listed',
    window_from: null,
    minutes_url: null,
    official_hosts: ['leg.wa.gov'],
    sort: 110,
    ...overrides,
  };
}

/** The `<excerpt>` of each item of a block text. */
function excerpts(text: string): string[] {
  return [...text.matchAll(/<excerpt>([\s\S]*?)<\/excerpt>/g)].map((m) => m[1] ?? '');
}

describe('PIPE-issue-screen', () => {
  it('antisemitism is kept out by the negative pattern and still reaches the model screen', () => {
    const item = measure(1, { title: 'Condemning antisemitism and affirming support for Israel' });
    const { flagged, toModel } = keywordScreen([item], RULES);
    expect(flagged.size).toBe(0);
    expect(toModel).toEqual([item.measureKey]);
    const [block] = screenBlocks([item]);
    expect(block?.items).toEqual([item.measureKey]);
  });

  it("a keyword hit goes on without the model's agreement", () => {
    const item = measure(2, { subjects: ['Landlord and tenant'] });
    const other = measure(3, { abstract: 'Limits eviction for nonpayment.' });
    const plain = measure(4);
    const { flagged, toModel } = keywordScreen([item, other, plain], RULES);
    expect(flagged.get(item.measureKey)).toEqual(['rent-housing']);
    expect(flagged.get(other.measureKey)).toEqual(['rent-housing']);
    expect(toModel).toEqual([plain.measureKey]);
    // The model saw nothing about them and flagged nothing: the union still takes them.
    const union = screenUnion(flagged, new Map(), [item.measureKey, other.measureKey]);
    expect([...union.values()]).toEqual(['keyword', 'keyword']);
  });

  it('blocks of 25', () => {
    const measures = Array.from({ length: 60 }, (_, i) => measure(i + 1));
    const blocks = screenBlocks(measures);
    expect(blocks.map((b) => b.items.length)).toEqual([25, 25, 10]);
    expect(blocks.flatMap((b) => b.items)).toEqual(measures.map((m) => m.measureKey));
    for (const block of blocks) {
      expect(block.sha256).toBe(createHash('sha256').update(block.text, 'utf8').digest('hex'));
      expect(block.text).toBe(block.text.normalize('NFC'));
      expect(block.body).toBe('wa-house');
    }
    // The same input gives the same hashes.
    expect(screenBlocks(measures).map((b) => b.sha256)).toEqual(blocks.map((b) => b.sha256));
    expect(new Set(blocks.map((b) => b.sha256)).size).toBe(3);
  });

  it('item text is the first 1,500 characters of the abstract, else the text', () => {
    const long = `${'a'.repeat(1499)}bc`;
    const [block] = screenBlocks([
      measure(1, { abstract: long, text: 'unused text' }),
      measure(2, { abstract: null, text: `${'t'.repeat(1500)}more` }),
      measure(3, { abstract: '', text: 'Only the text.' }),
      measure(4),
    ]);
    expect(excerpts(block?.text ?? '')).toEqual([
      long.slice(0, 1500),
      't'.repeat(1500),
      'Only the text.',
      '',
    ]);
  });

  it('model flags map n to measure keys', () => {
    const items = ['k1', 'k2', 'k3'];
    const flags = modelFlags(
      {
        status: 'ok',
        items: [
          { n: 1, measure_key: 'k1', issues: ['climate'] },
          { n: 3, measure_key: 'k3', issues: [] },
          { n: 2, measure_key: 'k2', issues: ['transit', 'climate'] },
        ],
      },
      items,
    );
    expect([...flags.entries()]).toEqual([
      ['k1', ['climate']],
      ['k2', ['transit', 'climate']],
    ]);
    expect(modelFlags({ status: 'invalid', items: [] }, items).size).toBe(0);
  });

  it('union values', () => {
    const keyword = new Map([
      ['k1', ['rent-housing']],
      ['k2', ['rent-housing']],
    ]);
    const model = new Map([
      ['k2', ['rent-housing']],
      ['k3', ['climate']],
    ]);
    const union = screenUnion(keyword, model, ['k1', 'k2', 'k3', 'k4']);
    expect([...union.entries()]).toEqual([
      ['k1', 'keyword'],
      ['k2', 'both'],
      ['k3', 'model'],
      ['k4', 'dropped'],
    ]);
  });

  it('measurement counts', () => {
    const union = new Map([
      ['k1', 'keyword'],
      ['k2', 'both'],
      ['k3', 'model'],
      ['k4', 'dropped'],
      ['k5', 'dropped'],
    ] as const);
    expect(screenMeasurement(union)).toEqual({
      measures_in: 5,
      keyword_hits: 2,
      model_additions: 1,
      dropped: 2,
    });
  });

  it('screen applies to state bodies with screen on only', () => {
    expect(screenApplies(body({}))).toBe(true);
    expect(screenApplies(body({ screen: 'off' }))).toBe(false);
    expect(
      screenApplies(
        body({ key: 'us-house', tier: 'congress', scope: 'US', state: null, screen: null }),
      ),
    ).toBe(false);
  });

  it('every issue has an entry', async () => {
    const issues = [...(await loadIssues())].sort((a, b) => a.sort - b.sort);
    const file = await loadScreenKeywords();
    expect(file?.map((row) => row.issue)).toEqual(issues.map((issue) => issue.id));
    for (const row of file ?? []) {
      expect(row.keywords.length).toBeGreaterThan(0);
      for (const pattern of [...row.keywords, ...row.negatives]) {
        expect(() => new RegExp(pattern, 'iu')).not.toThrow();
      }
    }
  });
});
