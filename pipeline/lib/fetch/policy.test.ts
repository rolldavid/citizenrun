// Unit tests for host and path policy resolution: path specificity, provisional entry shadowing
// for both terms gating and browser-vs-http mode, and strict compliance hard blocks.
import { describe, expect, it } from 'vitest';
import { loadSources, sourceHostRules } from '../data-files.ts';
import { compileModeRules, effectiveMode } from './modes.ts';
import type { ModeRule } from './modes.ts';
import {
  extractStaticPathPrefix,
  isHardBlockRule,
  isUrlTermsUnread,
  pathMatchesPrefix,
  resolveModePolicy,
} from './policy.ts';

function policyRule(overrides: Partial<ModeRule> & Pick<ModeRule, 'sourceId' | 'url'>): ModeRule {
  return {
    mode: 'http',
    reason: null,
    checkedOn: null,
    urlTemplate: null,
    hosts: [],
    ...overrides,
  };
}

describe('extractStaticPathPrefix & pathMatchesPrefix', () => {
  it('extracts static path prefixes and truncates dynamic template segments', () => {
    expect(extractStaticPathPrefix('https://city.example.gov/directory/')).toEqual({
      host: 'city.example.gov',
      path: '/directory',
    });
    expect(extractStaticPathPrefix('https://data.example.gov/SBE_CSV/CF/<YYYY_MM>/')).toEqual({
      host: 'data.example.gov',
      path: '/SBE_CSV/CF',
    });
    expect(extractStaticPathPrefix('https://data.example.gov/exports/{yyyy}/all.csv')).toEqual({
      host: 'data.example.gov',
      path: '/exports',
    });
    expect(extractStaticPathPrefix('https://city.example.gov/')).toEqual({
      host: 'city.example.gov',
      path: '/',
    });
    expect(extractStaticPathPrefix('not-a-url')).toBeNull();
  });

  it('matches path prefixes on segment boundaries only and excludes root', () => {
    expect(pathMatchesPrefix('/directory', '/directory')).toBe(true);
    expect(pathMatchesPrefix('/directory/', '/directory')).toBe(true);
    expect(pathMatchesPrefix('/directory/official-1', '/directory')).toBe(true);
    expect(pathMatchesPrefix('/directory-archive/old', '/directory')).toBe(false);
    expect(pathMatchesPrefix('/anything', '/')).toBe(false);
  });
});

describe('host-shadowing policy resolution', () => {
  it('prevents an unrelated provisional browser crawl_host entry from shadowing a reviewed plain-HTTP path', () => {
    const provisional = policyRule({
      sourceId: 'zz-city-charter',
      url: 'https://city.example.gov/government/city-charter-rules-and-codes',
      hosts: ['city.example.gov'],
      mode: 'browser',
      reason: 'refused_plain_client',
      checkedOn: '2026-12-09',
      termsReadOn: null,
    });
    const reviewedDirectory = policyRule({
      sourceId: 'zz-city-directory',
      url: 'https://city.example.gov/directory',
      hosts: ['city.example.gov'],
      mode: 'http',
      reason: null,
      checkedOn: null,
      termsReadOn: '2026-12-22',
    });
    const rules = compileModeRules([provisional, reviewedDirectory]);
    const unread = new Set(['zz-city-charter']);

    // Exact match and sub-paths under /directory use the reviewed HTTP adapter.
    for (const url of [
      'https://city.example.gov/directory',
      'https://city.example.gov/directory/district-4',
    ]) {
      const decision = resolveModePolicy(url, rules, unread);
      expect(decision.sourceId).toBe('zz-city-directory');
      expect(decision.mode).toBe('http');
      expect(decision.termsUnread).toBe(false);
      expect(decision.hardBlocked).toBe(false);
      expect(effectiveMode(url, rules, {})).toEqual({
        mode: 'http',
        sourceId: 'zz-city-directory',
        reason: null,
      });
      expect(isUrlTermsUnread(url, rules, unread)).toBe(false);
    }

    // The unreviewed browser path itself stays safely gated as browser + terms_unread.
    const charterUrl = 'https://city.example.gov/government/city-charter-rules-and-codes';
    const charterDecision = resolveModePolicy(charterUrl, rules, unread);
    expect(charterDecision.sourceId).toBe('zz-city-charter');
    expect(charterDecision.mode).toBe('browser');
    expect(charterDecision.termsUnread).toBe(true);
    expect(isUrlTermsUnread(charterUrl, rules, unread)).toBe(true);
  });

  it('prefers the longest matching path prefix among multiple entries on one host', () => {
    const rootBrowser = policyRule({
      sourceId: 'zz-root',
      url: 'https://portal.example.gov/',
      hosts: ['portal.example.gov'],
      mode: 'browser',
      reason: 'script_rendered',
      checkedOn: '2026-12-01',
      termsReadOn: null,
    });
    const dataPrefixHttp = policyRule({
      sourceId: 'zz-data',
      url: 'https://portal.example.gov/data',
      mode: 'http',
      termsReadOn: '2026-12-10',
    });
    const deepBrowserReviewed = policyRule({
      sourceId: 'zz-data-interactive',
      url: 'https://portal.example.gov/data/interactive',
      mode: 'browser',
      reason: 'json_app',
      checkedOn: '2026-12-15',
      termsReadOn: '2026-12-15',
    });
    const rules = compileModeRules([rootBrowser, dataPrefixHttp, deepBrowserReviewed]);
    const unread = new Set(['zz-root']);

    expect(
      resolveModePolicy('https://portal.example.gov/data/interactive/search', rules, unread),
    ).toMatchObject({
      sourceId: 'zz-data-interactive',
      mode: 'browser',
      matchKind: 'path_prefix',
      termsUnread: false,
    });
    expect(
      resolveModePolicy('https://portal.example.gov/data/export.csv', rules, unread),
    ).toMatchObject({
      sourceId: 'zz-data',
      mode: 'http',
      matchKind: 'path_prefix',
      termsUnread: false,
    });
    expect(resolveModePolicy('https://portal.example.gov/other', rules, unread)).toMatchObject({
      sourceId: 'zz-root',
      mode: 'browser',
      matchKind: 'host_root',
      termsUnread: true,
    });
  });

  it('does not trigger terms_unread when an explicitly reviewed entry covers the exact same URL', () => {
    const provisionalBrowser = policyRule({
      sourceId: 'zz-provisional',
      url: 'https://finance.example.gov/',
      hosts: ['finance.example.gov'],
      mode: 'browser',
      reason: 'refused_plain_client',
      checkedOn: '2026-12-09',
      termsReadOn: null,
    });
    const reviewedAdapter = policyRule({
      sourceId: 'zz-reviewed-cf',
      url: 'https://finance.example.gov/',
      mode: 'http',
      termsReadOn: '2026-11-29',
    });
    const rules = compileModeRules([provisionalBrowser, reviewedAdapter]);
    const unread = new Set(['zz-provisional']);

    // Same exact URL: stricter mode ('browser') still wins, while the reviewed entry clears termsUnread.
    const decision = resolveModePolicy('https://finance.example.gov/', rules, unread);
    expect(decision.mode).toBe('browser');
    expect(decision.termsUnread).toBe(false);
    expect(isUrlTermsUnread('https://finance.example.gov/', rules, unread)).toBe(false);
  });

  it('prefers a host-root reviewed entry over an unrelated deep-path host fallback', () => {
    const rootHttp = policyRule({
      sourceId: 'zz-root-offices',
      url: 'https://state.example.gov/',
      hosts: ['state.example.gov'],
      mode: 'http',
      termsReadOn: '2026-12-10',
    });
    const deepProvisional = policyRule({
      sourceId: 'zz-deep-policy',
      url: 'https://state.example.gov/info-details/site-policies',
      hosts: ['state.example.gov'],
      mode: 'browser',
      reason: 'refused_plain_client',
      checkedOn: '2026-12-09',
      termsReadOn: null,
    });
    const rules = compileModeRules([rootHttp, deepProvisional]);
    const unread = new Set(['zz-deep-policy']);

    expect(
      resolveModePolicy('https://state.example.gov/orgs/council', rules, unread),
    ).toMatchObject({
      sourceId: 'zz-root-offices',
      mode: 'http',
      matchKind: 'host_root',
      termsUnread: false,
    });
    expect(
      resolveModePolicy('https://state.example.gov/info-details/site-policies', rules, unread),
    ).toMatchObject({
      sourceId: 'zz-deep-policy',
      mode: 'browser',
      matchKind: 'exact',
      termsUnread: true,
    });
  });

  it('hard blocks (forbidden, link_only, terms_forbid, mode: manual) ALWAYS beat more specific reviewed entries', () => {
    const reviewedDirectory = policyRule({
      sourceId: 'zz-dir',
      url: 'https://blocked.example.gov/directory',
      hosts: ['blocked.example.gov'],
      mode: 'http',
      termsReadOn: '2026-12-22',
    });

    const cases: readonly { readonly label: string; readonly block: ModeRule }[] = [
      {
        label: 'forbidden host-wide',
        block: policyRule({
          sourceId: 'zz-forbidden',
          url: 'https://blocked.example.gov/',
          hosts: ['blocked.example.gov'],
          mode: 'http',
          forbidden: true,
        }),
      },
      {
        label: 'link_only host-wide',
        block: policyRule({
          sourceId: 'zz-link-only',
          url: 'https://blocked.example.gov/',
          hosts: ['blocked.example.gov'],
          mode: 'http',
          linkOnly: true,
        }),
      },
      {
        label: 'terms_forbid host-wide',
        block: policyRule({
          sourceId: 'zz-terms-forbid',
          url: 'https://blocked.example.gov/legal',
          hosts: ['blocked.example.gov'],
          mode: 'manual',
          reason: 'terms_forbid',
          checkedOn: '2026-12-01',
        }),
      },
      {
        label: 'manual host-wide',
        block: policyRule({
          sourceId: 'zz-manual',
          url: 'https://blocked.example.gov/login',
          hosts: ['blocked.example.gov'],
          mode: 'manual',
          reason: 'login_or_captcha',
          checkedOn: '2026-12-01',
        }),
      },
    ];

    for (const { label, block } of cases) {
      expect(isHardBlockRule(block), label).toBe(true);
      const rules = compileModeRules([reviewedDirectory, block]);
      const decision = resolveModePolicy('https://blocked.example.gov/directory', rules);
      expect(decision.hardBlocked, label).toBe(true);
      expect(decision.sourceId, label).toBe(block.sourceId);
      if (block.mode === 'manual') {
        expect(effectiveMode('https://blocked.example.gov/directory', rules, {}).mode, label).toBe(
          'manual',
        );
      }
    }
  });

  it('resolves the real data/sources.yaml register cleanly for lacity.gov, maps.lacity.org, and apps.elections.virginia.gov', async () => {
    const sources = await loadSources();
    const { modeRules } = sourceHostRules(sources);
    expect(modeRules).toBeDefined();
    if (!modeRules) return;
    const unread = new Set(
      sources.filter((s) => s.mode === 'browser' && s.terms_read_on === null).map((s) => s.id),
    );

    const laDir = resolveModePolicy(
      'https://maps.lacity.org/lahub/rest/services/Boundaries/MapServer/13/query?where=1%3D1&outFields=NAME,District,District_Name&returnGeometry=false&f=json',
      modeRules,
      unread,
    );
    expect(sources.find((s) => s.id === 'ca-la-officials')?.hosts).toContain('maps.lacity.org');
    expect(laDir.sourceId).toBeNull();
    expect(laDir.mode).toBe('http');
    expect(laDir.termsUnread).toBe(false);

    const laCharter = resolveModePolicy(
      'https://lacity.gov/government/city-charter-rules-and-codes',
      modeRules,
      unread,
    );
    expect(laCharter.sourceId).toBe('ca-lacity-gov');
    expect(laCharter.mode).toBe('browser');
    expect(laCharter.termsUnread).toBe(false);

    const vaCf = resolveModePolicy(
      'https://apps.elections.virginia.gov/SBE_CSV/CF/2026_11/ScheduleA.csv',
      modeRules,
      unread,
    );
    expect(vaCf.mode).toBe('http');
    expect(vaCf.termsUnread).toBe(false);

    const dcResults = resolveModePolicy(
      'https://electionresults.dcboe.org/Downloads/Reports/November_3_2026_General_Election_Certified_Results.csv',
      modeRules,
      unread,
    );
    expect(dcResults.mode).toBe('http');
    expect(dcResults.termsUnread).toBe(false);
  });
});
