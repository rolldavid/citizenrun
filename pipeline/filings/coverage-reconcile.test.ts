import { describe, expect, it } from 'vitest';
import { loadCrawlRegistries } from '../crawl/registry-schema.ts';
import { loadSnapshotSources, loadSources } from '../lib/data-files.ts';
import { buildFilingRegistry } from './adapters/index.ts';
import { loadTableAdapterConfigs } from './adapters/table/config.ts';
import { reconcileFilingAuthorityCoverage } from './coverage-reconcile.ts';
import { localOnlySources } from './local-only.ts';

describe('national filing-authority and 14-jurisdiction candidate-route reconciliation', () => {
  it('reconciles all 51 states/DC, US, and 5 territories against committed registries with NE present and all 14 zero-adapter jurisdictions explicitly dispositioned', async () => {
    const [tableConfigs, snapshots, crawlRegistries, sources] = await Promise.all([
      loadTableAdapterConfigs(),
      loadSnapshotSources(),
      loadCrawlRegistries(),
      loadSources(),
    ]);
    const registry = buildFilingRegistry(tableConfigs);
    const electionAuthorities = crawlRegistries.entries
      .filter((item) => item.category === 'election_authority')
      .map((item) => item.entry);
    const localOnly = localOnlySources(registry.adapters, sources, {});

    const report = reconcileFilingAuthorityCoverage({
      adapters: registry.adapters,
      snapshots,
      electionAuthorities,
      sources,
      localOnly,
    });

    // 51/51 states + DC now have an election-authority crawl registry entry (Nebraska fixed!).
    expect(report.totals.statesAndDc).toBe(51);
    expect(report.totals.electionAuthorityCoveredStates).toBe(51);
    expect(report.missingElectionAuthorityStates).toEqual([]);

    const ne = report.statesAndDc.find((row) => row.code === 'NE');
    expect(ne).toBeDefined();
    expect(ne?.hasElectionAuthorityEntry).toBe(true);
    expect(ne?.electionAuthorityCount).toBeGreaterThanOrEqual(1);
    expect(ne?.directAdapterIds).toContain('ne-sos');
    expect(ne?.routeClass).toBe('direct_adapter');

    // Every one of the 14 zero-adapter jurisdictions is explicitly reported with disposition and next action.
    expect(report.uncoveredDirectAdapterJurisdictions).toEqual([
      'AL',
      'AR',
      'CT',
      'HI',
      'IA',
      'IN',
      'MA',
      'ME',
      'MN',
      'NV',
      'NY',
      'OR',
      'RI',
      'SD',
    ]);
    expect(report.registrySiteWithoutListPagesJurisdictions).toEqual([
      'IA',
      'IN',
      'ME',
      'MN',
      'NV',
      'NY',
      'RI',
    ]);
    expect(report.registryCandidatePagesOnlyJurisdictions).toEqual(['AR', 'CT', 'HI', 'OR']);
    expect(report.snapshotOnlyJurisdictions).toEqual(['AL', 'MA', 'SD']);

    for (const code of report.uncoveredDirectAdapterJurisdictions) {
      const row = report.statesAndDc.find((r) => r.code === code);
      expect(row?.disposition.length).toBeGreaterThan(20);
      expect(row?.nextAction.length).toBeGreaterThan(20);
    }

    // Indiana's explicit in-sos schedule gap is surfaced both on IN and in unscheduledHourlySources.
    const indiana = report.statesAndDc.find((row) => row.code === 'IN');
    expect(indiana?.unscheduledHourlySourceIds).toContain('in-sos');
    expect(indiana?.nextAction).toContain('in-sos');
    expect(report.unscheduledHourlySources.some((gap) => gap.id === 'in-sos')).toBe(true);

    // Massachusetts preserves its private-contact restriction note.
    const ma = report.statesAndDc.find((row) => row.code === 'MA');
    expect(ma?.nextAction).toContain('private-contact');

    // Federal (`US`) and all 5 U.S. territories (`AS`, `GU`, `MP`, `PR`, `VI`) are reported explicitly.
    expect(report.federal.code).toBe('US');
    expect(report.federal.directAdapterIds).toContain('fec');
    expect(report.federal.directAdapterIds).toContain('fec-f2');
    expect(report.totals.territories).toBe(5);
    expect(report.territories.map((t) => t.code)).toEqual(['AS', 'GU', 'MP', 'PR', 'VI']);
    for (const territory of report.territories) {
      expect(territory.disposition.length).toBeGreaterThan(10);
      expect(territory.nextAction.length).toBeGreaterThan(10);
    }
  });

  it('flags a missing election-authority registry entry immediately rather than hiding the gap', async () => {
    const [tableConfigs, snapshots, crawlRegistries] = await Promise.all([
      loadTableAdapterConfigs(),
      loadSnapshotSources(),
      loadCrawlRegistries(),
    ]);
    const registry = buildFilingRegistry(tableConfigs);
    const withoutNe = crawlRegistries.entries
      .filter((item) => item.category === 'election_authority' && item.entry.state !== 'NE')
      .map((item) => item.entry);

    const report = reconcileFilingAuthorityCoverage({
      adapters: registry.adapters,
      snapshots,
      electionAuthorities: withoutNe,
    });

    expect(report.totals.electionAuthorityCoveredStates).toBe(50);
    expect(report.missingElectionAuthorityStates).toEqual(['NE']);
    const ne = report.statesAndDc.find((row) => row.code === 'NE');
    expect(ne?.hasElectionAuthorityEntry).toBe(false);
    expect(ne?.disposition).toContain('missing an election-authority crawl registry entry');
  });
});
