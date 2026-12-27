import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  TERM_LIMITS_DIR,
  TermLimitsFileSchema,
  loadTermLimitsDirSync,
  loadTermLimitsFile,
} from './data-files-term-limits.ts';
import { DataFileError } from './yaml.ts';

describe('data/term-limits/co.yaml', () => {
  it('loads and validates Colorado constitutional term-limit rules and session convening dates', async () => {
    const co = await loadTermLimitsFile('CO');
    expect(co).not.toBeNull();
    expect(co?.state).toBe('CO');

    const byType = new Map(co?.rules.map((r) => [r.office_type, r]));
    expect(byType.get('state-senate')).toMatchObject({
      max_consecutive_terms: 2,
      term_years: 4,
      partial_term_rule: 'half_or_more',
      citation: 'Colo. Const. art. V, sec. 3(2)',
      source_url: 'https://olls.info/crs/crs2026-title-00.pdf',
    });
    expect(byType.get('state-house')).toMatchObject({
      max_consecutive_terms: 4,
      term_years: 2,
      partial_term_rule: 'half_or_more',
      citation: 'Colo. Const. art. V, sec. 3(2)',
      source_url: 'https://olls.info/crs/crs2026-title-00.pdf',
    });
    for (const execType of [
      'governor',
      'statewide-executive-other',
      'secretary-of-state',
      'state-treasurer',
      'attorney-general',
    ]) {
      expect(byType.get(execType)).toMatchObject({
        max_consecutive_terms: 2,
        term_years: 4,
        partial_term_rule: 'half_or_more',
        citation: 'Colo. Const. art. IV, sec. 1(2)',
        source_url: 'https://olls.info/crs/crs2026-title-00.pdf',
      });
    }

    expect(co?.publications.map((p) => [p.chamber, p.url])).toEqual([
      ['upper', 'https://content.leg.colorado.gov/publications/senate-term-limits'],
      ['lower', 'https://content.leg.colorado.gov/publications/house-term-limits'],
    ]);
    expect(co?.session_starts.map((s) => [s.assembly, s.sworn_in])).toEqual([
      [72, '2019-01-04'],
      [73, '2021-01-13'],
      [74, '2023-01-09'],
      [75, '2025-01-08'],
      [76, '2027-01-11'],
    ]);
    expect(co?.members).toEqual([]);
  });

  it('rejects vacant member rows that carry a sworn_in date or term_limit_year', () => {
    const invalid = TermLimitsFileSchema.safeParse({
      schema_version: 1,
      state: 'ZZ',
      rules: [
        {
          office_type: 'state-senate',
          max_consecutive_terms: 2,
          term_years: 4,
          partial_term_rule: 'half_or_more',
          citation: 'Fixture Const. art. 1',
          source_url: 'https://example.test/const',
          quote: 'Fixture limit.',
        },
      ],
      assembly: 75,
      members: [
        {
          chamber: 'upper',
          district: '17',
          assembly: 75,
          sworn_in: '2019-01-04',
          term_limit_year: 2026,
          vacant: true,
          source_url: 'https://example.test/limits',
        },
      ],
    });
    expect(invalid.success).toBe(false);
  });

  it('rejects mismatched state code and filename in loadTermLimitsDirSync', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pipeline-term-limits-'));
    try {
      await mkdir(join(dir, TERM_LIMITS_DIR), { recursive: true });
      await writeFile(
        join(dir, TERM_LIMITS_DIR, 'co.yaml'),
        [
          'schema_version: 1',
          "state: 'WY'",
          'rules:',
          "  - office_type: 'state-senate'",
          '    max_consecutive_terms: 2',
          '    term_years: 4',
          "    partial_term_rule: 'half_or_more'",
          "    citation: 'Fixture Const. art. 1'",
          "    source_url: 'https://example.test/const'",
          "    quote: 'Fixture limit.'",
          '',
        ].join('\n'),
        'utf8',
      );
      expect(() => loadTermLimitsDirSync(dir)).toThrow(DataFileError);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
