import { describe, expect, it } from 'vitest';
import { loadSources, sourceHosts } from './data-files.ts';
import {
  STATE_RULE_FIELDS,
  StateRulesFileSchema,
  loadAllStateRules,
  loadStateRulesForState,
  stateRulesByField,
  validateStateRulesFile,
} from './state-rules.ts';

describe('state rules data layer', () => {
  it('loads and validates all 307 verified rules across all state files', async () => {
    const files = await loadAllStateRules();
    expect(files.length).toBe(52);

    const allRules = files.flatMap((file) =>
      file.rules.map((rule) => ({ state: file.state, ...rule })),
    );
    expect(allRules.length).toBe(307);

    const byField = new Map<string, number>();
    for (const rule of allRules) {
      byField.set(rule.field, (byField.get(rule.field) ?? 0) + 1);
      expect(rule.quote.trim().length).toBeGreaterThan(0);
      expect(rule.citation.trim().length).toBeGreaterThan(0);
      expect(rule.value.trim().length).toBeGreaterThan(0);
      expect(rule.applies_to.trim().length).toBeGreaterThan(0);
      expect(rule.source_url.startsWith('https://')).toBe(true);
    }

    for (const field of STATE_RULE_FIELDS) {
      expect(byField.get(field) ?? 0).toBeGreaterThan(0);
    }
    expect(byField.get('vacancy_county')).toBe(45);
    expect(byField.get('vacancy_city')).toBe(40);
    expect(byField.get('vacancy_school')).toBe(30);
    expect(byField.get('recount_rule')).toBe(40);
    expect(byField.get('tie_rule')).toBe(38);
    expect(byField.get('recall_signatures')).toBe(35);
    expect(byField.get('sore_loser_rule')).toBe(32);
    expect(byField.get('childcare_from_campaign_funds')).toBe(28);
    expect(byField.get('holdover')).toBe(7);
    expect(byField.get('write_in_filing')).toBe(11);
    expect(byField.get('resign_to_run')).toBe(1);

    const staticCopyNotes = allRules.filter((r) => r.note?.includes('fixed copy'));
    expect(staticCopyNotes.length).toBe(23);

    const sources = await loadSources();
    const uncitable = new Set(
      sources
        .filter((row) => row.forbidden && !(row.mode === 'manual' && row.owner_item !== undefined))
        .flatMap((row) => sourceHosts(row)),
    );
    for (const rule of allRules) {
      const host = new URL(rule.source_url).hostname;
      expect(
        [...uncitable].some((h) => host === h || host.endsWith(`.${h}`)),
        `${rule.state} ${rule.field}: ${rule.source_url}`,
      ).toBe(false);
    }
  });

  it('loads a single state file and filters by field', async () => {
    const us = await loadStateRulesForState('US');
    expect(us).not.toBeNull();
    expect(us?.state).toBe('US');
    const childcare = us === null ? [] : stateRulesByField(us, 'childcare_from_campaign_funds');
    expect(childcare.length).toBe(1);
    const indiana = await loadStateRulesForState('IN');
    expect(indiana).not.toBeNull();
    const inHoldover = indiana === null ? [] : stateRulesByField(indiana, 'holdover');
    expect(inHoldover.length).toBe(6);
    expect(inHoldover.some((r) => r.applies_to === 'township board')).toBe(true);
    const michigan = await loadStateRulesForState('MI');
    expect(michigan).not.toBeNull();
    const miHoldover = michigan === null ? [] : stateRulesByField(michigan, 'holdover');
    expect(miHoldover.map((r) => r.citation)).toEqual(['MCL 168.362']);
    expect(await loadStateRulesForState('ZZ')).toBeNull();
  });

  it('rejects duplicate scopes and inverted valid_from/valid_to dates', () => {
    const parsed = StateRulesFileSchema.parse({
      schema_version: 1,
      state: 'TX',
      rules: [
        {
          field: 'tie_rule',
          applies_to: 'all',
          value: 'lot',
          citation: 'Tex. Elec. Code 2.002',
          source_url: 'https://statutes.capitol.texas.gov/',
          quote: 'cast lots to determine the winner',
          valid_from: '2028-01-01',
          valid_to: '2027-01-01',
        },
        {
          field: 'tie_rule',
          applies_to: 'all',
          value: 'runoff',
          citation: 'Tex. Elec. Code 2.002',
          source_url: 'https://statutes.capitol.texas.gov/',
          quote: 'second election',
        },
      ],
    });
    const problems = validateStateRulesFile(parsed, 'CA');
    expect(problems).toHaveLength(3);
    expect(problems[0]).toContain('does not match expected CA');
    expect(problems[1]).toContain('valid_from');
    expect(problems[2]).toContain('duplicate');
  });
});
