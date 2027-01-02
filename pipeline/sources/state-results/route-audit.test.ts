import { describe, expect, it } from 'vitest';
import { PIPELINE_STATES } from '../../lib/states.ts';
import { STATE_RESULTS_SOURCES } from './index.ts';
import { reconcileResultsRoutes } from './route-audit.ts';

describe('results route reconciliation and robots-only audit', () => {
  it('explicitly classifies ME, MS, NH, and OK as robots-only manual dependencies while honoring all restrictions', () => {
    const all51 = PIPELINE_STATES.map((entry) => entry.code);
    const audit = reconcileResultsRoutes({
      expectedStates: all51,
      stage2States: all51,
      sourcesByState: STATE_RESULTS_SOURCES,
    });

    expect(audit.expectedCount).toBe(51);
    expect(audit.robotsOnlyStates).toEqual(['ME', 'MS', 'NH', 'OK']);
    expect(audit.missingRouteStates).toEqual([]);
    expect(audit.missingStage2States).toEqual([]);

    for (const code of ['ME', 'MS', 'NH', 'OK']) {
      const row = audit.jurisdictions.find((j) => j.state === code);
      expect(row, code).toBeDefined();
      expect(row?.disposition).toBe('robots_only_manual');
      expect(row?.manualDependency).toBe(true);
      expect(row?.allowedAutomatedFetch).toBe(false);
      expect(row?.restrictionsPreserved).toBe(true);
      expect(row?.exportSourceIds).toEqual([]);
      expect(row?.robotsSourceIds.length).toBeGreaterThan(0);
    }

    // Territories registered outside the 51-code matrix are reported separately.
    expect(audit.territoryRegistrations.map((t) => t.code)).toEqual(['AS', 'GU', 'MP', 'PR']);
    for (const territory of audit.territoryRegistrations) {
      expect(territory.endToEndVerified).toBe(false);
    }
  });

  it('flags jurisdictions missing from stage 2 or missing from STATE_RESULTS_SOURCES', () => {
    const audit = reconcileResultsRoutes({
      expectedStates: ['CA', 'ME', 'WA', 'ZZ'],
      stage2States: ['CA', 'ME'],
      sourcesByState: {
        CA: [{ id: 'ca-sos-results', status: 'export' }],
        ME: [{ id: 'me-sos-results', status: 'robots' }],
        WA: [{ id: 'wa-results', status: 'export' }],
      },
    });

    expect(audit.automatedExportStates).toEqual(['CA']);
    expect(audit.robotsOnlyStates).toEqual(['ME']);
    expect(audit.missingStage2States).toEqual(['WA']);
    expect(audit.missingRouteStates).toEqual(['ZZ']);
    expect(audit.jurisdictions.find((j) => j.state === 'WA')?.allowedAutomatedFetch).toBe(false);
    expect(audit.jurisdictions.find((j) => j.state === 'ZZ')?.allowedAutomatedFetch).toBe(false);
  });
});
