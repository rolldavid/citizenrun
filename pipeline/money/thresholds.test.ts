import { describe, expect, it } from 'vitest';
import { loadFundingFiles } from '../lib/data-files.ts';
import { repoRoot } from '../lib/paths.ts';
import { DataFileError, parseYamlWith } from '../lib/yaml.ts';
import { STATE_ITEMISATION_THRESHOLDS_CENTS } from './donor-stats.ts';
import {
  FundingThresholdsFileSchema,
  explainNoReportRequired,
  groupHistoricalRunsByPerson,
  indexFundingThresholds,
  loadFundingThresholds,
  thresholdForScope,
} from './thresholds.ts';
import type { HistoricalCycleRun } from './thresholds.ts';

describe('data/funding/thresholds.yaml', () => {
  it('loads and validates every scope in data/funding/scopes.yaml with consistent itemisation thresholds', () => {
    const thresholds = loadFundingThresholds();
    expect(thresholds.length).toBeGreaterThanOrEqual(30);
    expect(Object.isFrozen(thresholds)).toBe(true);
    expect(Object.isFrozen(thresholds[0])).toBe(true);

    const byScope = indexFundingThresholds(thresholds);
    const funding = loadFundingFiles(repoRoot());
    for (const scopeEntry of funding.scopes) {
      const entry = thresholdForScope(scopeEntry.scope, byScope);
      expect(entry, `missing threshold entry for ${scopeEntry.scope}`).not.toBeNull();
      expect(entry?.itemisation_threshold_cents).toBe(
        STATE_ITEMISATION_THRESHOLDS_CENTS[scopeEntry.scope],
      );
      expect(entry?.source_url).toMatch(/^https:\/\//u);
    }
  });

  it('records cited statutory registration, exemption, and itemisation thresholds for federal and key states', () => {
    const thresholds = indexFundingThresholds(loadFundingThresholds());

    expect(thresholdForScope('federal', thresholds)).toMatchObject({
      registration_threshold_cents: 500_000,
      filing_exemption_cents: 500_000,
      itemisation_threshold_cents: 20_000,
    });
    expect(thresholdForScope('WA', thresholds)).toMatchObject({
      filing_exemption_cents: 700_000,
      itemisation_threshold_cents: 10_000,
    });
    expect(thresholdForScope('VT', thresholds)).toMatchObject({
      registration_threshold_cents: 50_000,
      filing_exemption_cents: 50_000,
    });
    expect(thresholdForScope('KY', thresholds)).toMatchObject({
      filing_exemption_cents: 300_000,
    });
    expect(thresholdForScope('CA', thresholds)).toMatchObject({
      registration_threshold_cents: 200_000,
      filing_exemption_cents: 200_000,
      itemisation_threshold_cents: 10_000,
    });
    expect(thresholdForScope('TX', thresholds)).toMatchObject({
      filing_exemption_cents: 108_000,
      itemisation_threshold_cents: 11_000,
    });
    expect(thresholdForScope('NY', thresholds)).toMatchObject({
      filing_exemption_cents: 100_000,
      itemisation_threshold_cents: 9_900,
    });
    expect(thresholdForScope('VA', thresholds)).toMatchObject({
      filing_exemption_cents: 100_000,
      itemisation_threshold_cents: 10_000,
    });
    expect(thresholdForScope('NC', thresholds)).toMatchObject({
      filing_exemption_cents: 100_000,
      itemisation_threshold_cents: 5_000,
    });
    expect(thresholdForScope('MN', thresholds)).toMatchObject({
      registration_threshold_cents: 75_000,
      filing_exemption_cents: 75_000,
      itemisation_threshold_cents: 20_000,
    });
    expect(thresholdForScope('MA', thresholds)).toMatchObject({
      registration_threshold_cents: 0,
      filing_exemption_cents: 0,
      itemisation_threshold_cents: 5_000,
    });
    expect(thresholdForScope('PA', thresholds)).toMatchObject({
      registration_threshold_cents: 25_000,
      filing_exemption_cents: 25_000,
      itemisation_threshold_cents: 5_000,
    });
  });

  it('produces clear statutory explanations for no-report-required scopes and flags $0 scopes', () => {
    const thresholds = loadFundingThresholds();

    const wa = explainNoReportRequired('WA', thresholds);
    expect(wa).not.toBeNull();
    expect(wa?.filing_exemption_cents).toBe(700_000);
    expect(wa?.zero_threshold_scope).toBe(false);
    expect(wa?.explanation).toContain('$7,000');

    const ma = explainNoReportRequired('MA', thresholds);
    expect(ma).not.toBeNull();
    expect(ma?.zero_threshold_scope).toBe(true);

    expect(explainNoReportRequired('ZZ', thresholds)).toBeNull();
  });

  it('rejects duplicate scopes, negative amounts, non-https URLs, and unknown keys', () => {
    const valid = [
      '- scope: WA',
      '  agency_name: Washington PDC',
      '  registration_threshold_cents: 0',
      '  filing_exemption_cents: 700000',
      '  itemisation_threshold_cents: 10000',
      '  no_report_explanation: Mini-reporting applies up to $7,000.',
      '  statute_citation: RCW 42.17A.235',
      '  source_url: https://www.pdc.wa.gov/',
    ].join('\n');

    expect(() => parseYamlWith(valid, 'fixture.yaml', FundingThresholdsFileSchema)).not.toThrow();
    expect(() =>
      parseYamlWith(`${valid}\n${valid}`, 'fixture.yaml', FundingThresholdsFileSchema),
    ).toThrow(DataFileError);
    expect(() =>
      parseYamlWith(
        valid.replace('https://www.pdc.wa.gov/', 'http://www.pdc.wa.gov/'),
        'fixture.yaml',
        FundingThresholdsFileSchema,
      ),
    ).toThrow(DataFileError);
    expect(() =>
      parseYamlWith(
        valid.replace('filing_exemption_cents: 700000', 'filing_exemption_cents: -1'),
        'fixture.yaml',
        FundingThresholdsFileSchema,
      ),
    ).toThrow(DataFileError);
    expect(() =>
      parseYamlWith(
        `${valid}\n  extra_key: disallowed`,
        'fixture.yaml',
        FundingThresholdsFileSchema,
      ),
    ).toThrow(DataFileError);
  });

  it('groups multi-cycle historical runs by person newest-first and deduplicates repeats', () => {
    const runs: HistoricalCycleRun[] = [
      {
        person_key: 'openstates:ocd-person/1',
        scope: 'WA',
        cycle: 2022,
        filer_id: 'F-10',
        role: 'former_official',
      },
      {
        person_key: 'openstates:ocd-person/1',
        scope: 'WA',
        cycle: 2026,
        filer_id: 'F-30',
        role: 'candidate',
      },
      {
        person_key: 'openstates:ocd-person/1',
        scope: 'WA',
        cycle: 2024,
        filer_id: 'F-20',
        role: 'officeholder',
      },
      {
        person_key: 'openstates:ocd-person/1',
        scope: 'WA',
        cycle: 2024,
        filer_id: 'F-20',
        role: 'officeholder',
      },
      {
        person_key: 'openstates:ocd-person/1',
        scope: 'federal',
        cycle: 2026,
        filer_id: 'C00999999',
        role: 'candidate',
      },
    ];
    const grouped = groupHistoricalRunsByPerson(runs);
    const history = grouped.get('openstates:ocd-person/1');
    expect(history).toEqual([
      {
        person_key: 'openstates:ocd-person/1',
        scope: 'WA',
        cycle: 2026,
        filer_id: 'F-30',
        role: 'candidate',
      },
      {
        person_key: 'openstates:ocd-person/1',
        scope: 'federal',
        cycle: 2026,
        filer_id: 'C00999999',
        role: 'candidate',
      },
      {
        person_key: 'openstates:ocd-person/1',
        scope: 'WA',
        cycle: 2024,
        filer_id: 'F-20',
        role: 'officeholder',
      },
      {
        person_key: 'openstates:ocd-person/1',
        scope: 'WA',
        cycle: 2022,
        filer_id: 'F-10',
        role: 'former_official',
      },
    ]);
  });
});
