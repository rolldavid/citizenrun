import { describe, expect, it } from 'vitest';
import { DataFileError } from '../lib/yaml.ts';
import {
  SummaryTiersFileSchema,
  formatSummaryTiers,
  loadSummaryTiers,
  parseSummaryTiers,
  tierIsOn,
  tierSettingsOf,
} from './summary-tiers.ts';
import type { SummaryTiersFile } from './summary-tiers.ts';

describe('data/records/summary-tiers.yaml', () => {
  it('holds the four tiers, each off, and enabled false until a measurement sets them', async () => {
    const file = await loadSummaryTiers();
    expect(file.enabled).toBe(false);
    expect(file.tiers.map((row) => row.tier)).toEqual([1, 2, 3, 4]);
    expect(file.tiers.every((row) => !row.on)).toBe(true);
    expect(tierIsOn(file, 1)).toBe(false);
  });

  it('the starting values are the plan defaults when no measurement has run', async () => {
    const file = await loadSummaryTiers();
    if (file.version !== 'start') return;
    expect(
      file.tiers.map((row) => [
        row.max_items,
        row.max_output_tokens,
        row.max_sentences,
        row.min_regen_days,
      ]),
    ).toEqual([
      [40, 400, 4, 0],
      [25, 300, 3, 0],
      [15, 220, 2, 14],
      [10, 160, 2, 30],
    ]);
  });

  it('the file is written exactly as it reads back', async () => {
    const file = await loadSummaryTiers();
    expect(parseSummaryTiers(formatSummaryTiers(file))).toEqual(file);
  });
});

describe('SummaryTiersFileSchema', () => {
  const BASE: SummaryTiersFile = {
    version: 'fixture-1',
    enabled: true,
    tiers: [
      {
        tier: 1,
        on: true,
        max_items: 40,
        max_output_tokens: 400,
        max_sentences: 4,
        min_regen_days: 0,
      },
      {
        tier: 2,
        on: true,
        max_items: 25,
        max_output_tokens: 300,
        max_sentences: 3,
        min_regen_days: 0,
      },
      {
        tier: 3,
        on: false,
        max_items: 15,
        max_output_tokens: 220,
        max_sentences: 2,
        min_regen_days: 14,
      },
      {
        tier: 4,
        on: false,
        max_items: 10,
        max_output_tokens: 160,
        max_sentences: 2,
        min_regen_days: 30,
      },
    ],
  };

  it('a tier is on only when the file is enabled', () => {
    expect(tierIsOn(BASE, 2)).toBe(true);
    expect(tierIsOn(BASE, 3)).toBe(false);
    expect(tierIsOn({ ...BASE, enabled: false }, 1)).toBe(false);
    expect(tierSettingsOf(BASE, 3).min_regen_days).toBe(14);
  });

  it('enabled needs tier 1 on', () => {
    const off = { ...BASE, tiers: BASE.tiers.map((row) => ({ ...row, on: row.tier !== 1 })) };
    expect(SummaryTiersFileSchema.safeParse(off).success).toBe(false);
    expect(SummaryTiersFileSchema.safeParse({ ...off, enabled: false }).success).toBe(true);
  });

  it('the tiers come once each, in order, within their limits', () => {
    const swapped = {
      ...BASE,
      tiers: [BASE.tiers[1], BASE.tiers[0], BASE.tiers[2], BASE.tiers[3]],
    };
    expect(SummaryTiersFileSchema.safeParse(swapped).success).toBe(false);
    expect(
      SummaryTiersFileSchema.safeParse({ ...BASE, tiers: BASE.tiers.slice(0, 3) }).success,
    ).toBe(false);
    const five = { ...BASE, tiers: BASE.tiers.map((row) => ({ ...row, max_sentences: 5 })) };
    expect(SummaryTiersFileSchema.safeParse(five).success).toBe(false);
    const long = { ...BASE, tiers: BASE.tiers.map((row) => ({ ...row, min_regen_days: 31 })) };
    expect(SummaryTiersFileSchema.safeParse(long).success).toBe(false);
    expect(() => parseSummaryTiers('version: x\nenabled: maybe\ntiers: []\n')).toThrow(
      DataFileError,
    );
  });
});
