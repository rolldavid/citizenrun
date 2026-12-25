import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repoRoot } from '../stages/shared/repo.ts';
import { findDamagedDollarQuotes } from './damaged-quotes.ts';

describe('findDamagedDollarQuotes', () => {
  it('flags stripped dollar prefixes before a thousands comma in quote and citation lines', () => {
    const sample = [
      'pay:',
      "  quote: 'Lt. Governor ,000.00'",
      "  citation: 'Annual salary (,466) effective July 1'",
      "  note: 'Ignored non-quote line ,000'",
    ].join('\n');
    expect(findDamagedDollarQuotes(sample)).toEqual([
      { line: 2, snippet: "quote: 'Lt. Governor ,000.00'" },
      { line: 3, snippet: "citation: 'Annual salary (,466) effective July 1'" },
    ]);
  });

  it('accepts intact dollar amounts and normal commas', () => {
    const intact = [
      'pay:',
      "  quote: 'Lt. Governor $144,000.00'",
      "  citation: 'Idaho Code 59-502 ($186,508 less $8,000 = $178,508), effective 2025'",
    ].join('\n');
    expect(findDamagedDollarQuotes(intact)).toEqual([]);
  });

  it('confirms repaired template files contain no stripped dollar amounts', async () => {
    const root = repoRoot();
    const repairedFiles = [
      'data/templates/id/courts.yaml',
      'data/templates/sc/counties.yaml',
      'data/templates/sd/statewide.yaml',
      'data/templates/tn/statewide.yaml',
      'data/templates/ut/courts.yaml',
      'data/templates/wa.yaml',
    ];
    for (const rel of repairedFiles) {
      const content = await readFile(join(root, rel), 'utf8');
      expect(findDamagedDollarQuotes(content), rel).toEqual([]);
    }
  });
});
