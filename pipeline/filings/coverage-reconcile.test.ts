import { describe, expect, it } from 'vitest';
import { loadCrawlRegistries } from '../crawl/registry-schema.ts';
import { loadSnapshotSources, loadSources } from '../lib/data-files.ts';
import { buildFilingRegistry } from './adapters/index.ts';
import { loadTableAdapterConfigs } from './adapters/table/config.ts';
import { reconcileFilingAuthorityCoverage } from './coverage-reconcile.ts';
import { localOnlySources } from './local-only.ts';

describe('national filing-authority and 51-jurisdiction candidate-route reconciliation', () => {
  it('reconciles all 51 states/DC, US, and 5 territories against committed registries with NE present and 0 zero-adapter jurisdictions', async () => {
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

    // All 51/51 states + DC now have at least one registered filing adapter (0 zero-adapter jurisdictions).
    expect(report.uncoveredDirectAdapterJurisdictions).toEqual([]);
    expect(report.registrySiteWithoutListPagesJurisdictions).toEqual([]);
    expect(report.registryCandidatePagesOnlyJurisdictions).toEqual([]);
    expect(report.snapshotOnlyJurisdictions).toEqual([]);
    expect(report.totals.directAdapterStates + report.totals.noticeOrLocalOnlyStates).toBe(51);

    for (const row of report.statesAndDc) {
      expect(row.adapterIds.length).toBeGreaterThanOrEqual(1);
      expect(row.disposition.length).toBeGreaterThan(20);
      expect(row.nextAction.length).toBeGreaterThan(20);
    }

    // Indiana's explicit in-sos schedule gap is surfaced both on IN and in unscheduledHourlySources.
    const indiana = report.statesAndDc.find((row) => row.code === 'IN');
    expect(indiana?.routeClass).toBe('direct_adapter');
    expect(indiana?.directAdapterIds).toContain('in-sos');
    expect(indiana?.unscheduledHourlySourceIds).toContain('in-sos');
    expect(indiana?.disposition).toContain('in-sos');
    expect(report.unscheduledHourlySources.some((gap) => gap.id === 'in-sos')).toBe(true);

    // Massachusetts has its direct campaign-finance adapter alongside its snapshot-only ma-sos path.
    const ma = report.statesAndDc.find((row) => row.code === 'MA');
    expect(ma?.routeClass).toBe('direct_adapter');
    expect(ma?.directAdapterIds).toContain('ma-ocpf-finance');
    expect(ma?.snapshotOnlyIds).toContain('ma-sos');
    expect(ma?.unscheduledHourlySourceIds).toContain('ma-sos');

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
