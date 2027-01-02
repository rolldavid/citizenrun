// The money logic's code tables against the reference files they copy: the Form 3L thresholds,
// and the agency each state money scope names through the source credits.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SOURCE_CREDITS, SOURCE_URL_MAX, STATE_CODES, parseSafeUrl } from '@citizenrun/shared';
import { FORM3L_THRESHOLD_CENTS_BY_YEAR, stateAgencyName } from '@citizenrun/shared/funding';
import { hostMatches } from '@citizenrun/shared/record';
import { STATE_MONEY_NOT_SHOWN, STATE_MONEY_SITES } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { z } from 'zod';
import { repoRoot } from './lib/repo-root.ts';

const ThresholdsSchema = z.array(
  z.object({ year: z.number().int(), threshold_cents: z.number().int() }).strict(),
);
const ScopesSchema = z.array(
  z
    .object({
      scope: z.string(),
      official_hosts: z.array(z.string()).optional(),
      state_site_url: z.string().optional(),
    })
    .loose(),
);
const SourcesSchema = z.array(
  z
    .object({
      id: z.string(),
      kind: z.string(),
      url: z.string().nullable().optional(),
      forbidden: z.boolean().optional(),
    })
    .loose(),
);

function readYaml(path: string): unknown {
  return parse(readFileSync(join(repoRoot(), path), 'utf8'));
}

const thresholds = ThresholdsSchema.parse(readYaml('data/funding/form3l-thresholds.yaml'));
const stateScopes = ScopesSchema.parse(readYaml('data/funding/scopes.yaml')).filter(
  (s) => s.scope !== 'federal',
);
const sources = SourcesSchema.parse(readYaml('data/sources.yaml'));

function hostOf(url: string | null | undefined): string | null {
  if (url === null || url === undefined) return null;
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** True when every dataset of data/sources.yaml on the scope's hosts is forbidden (left out of the credits). */
function allDatasetsForbidden(hosts: readonly string[]): boolean {
  const datasets = sources.filter((s) => {
    const host = hostOf(s.url);
    return s.kind === 'dataset' && host !== null && hostMatches(host, hosts);
  });
  return datasets.length > 0 && datasets.every((s) => s.forbidden === true);
}

/** The state scopes the credits can name; a scope whose datasets are all forbidden is skipped, and the skip printed. */
function checkedScopes(): Array<{ scope: string; hosts: readonly string[] }> {
  const checked: Array<{ scope: string; hosts: readonly string[] }> = [];
  for (const s of stateScopes) {
    const hosts = s.official_hosts ?? [];
    if (allDatasetsForbidden(hosts)) {
      process.stdout.write(
        `funding-reference-data: skipped ${s.scope}: every dataset on its hosts is forbidden\n`,
      );
      continue;
    }
    checked.push({ scope: s.scope, hosts });
  }
  return checked;
}

const PUBLISHERS: Readonly<Record<string, string>> = {
  WA: 'Washington State Public Disclosure Commission',
  TX: 'Texas Ethics Commission',
  VA: 'Virginia Department of Elections',
  NC: 'North Carolina State Board of Elections',
  LA: 'Louisiana Board of Ethics',
};

describe('funding reference data', () => {
  it('the Form 3L thresholds in code equal the data file', () => {
    const fromFile = Object.fromEntries(thresholds.map((t) => [t.year, t.threshold_cents]));
    expect(thresholds.length).toBeGreaterThan(0);
    expect(new Set(thresholds.map((t) => t.year)).size).toBe(thresholds.length);
    expect({ ...FORM3L_THRESHOLD_CENTS_BY_YEAR }).toEqual(fromFile);
  });

  it('every state scope names one agency', () => {
    const checked = checkedScopes();
    expect(stateScopes.length).toBeGreaterThan(0);
    for (const { scope, hosts } of checked) {
      expect(stateAgencyName(hosts, SOURCE_CREDITS), scope).not.toBeNull();
    }
  });

  it("each state's agency is its own publisher", () => {
    const loaded = new Map(checkedScopes().map((s) => [s.scope, s.hosts]));
    for (const [scope, publisher] of Object.entries(PUBLISHERS)) {
      const hosts = loaded.get(scope);
      if (hosts === undefined) {
        process.stdout.write(
          `funding-reference-data: skipped ${scope}: no checked entry in data/funding/scopes.yaml\n`,
        );
        continue;
      }
      expect(stateAgencyName(hosts, SOURCE_CREDITS), scope).toBe(publisher);
    }
  });
});

describe("the states' campaign money sites", () => {
  const TERRITORIES = ['PR', 'GU', 'VI', 'AS', 'MP'];

  it('one safe link for each of the 50 states and DC', () => {
    expect(Object.keys(STATE_MONEY_SITES).sort()).toEqual(
      STATE_CODES.filter((code) => !TERRITORIES.includes(code)).sort(),
    );
    for (const url of Object.values(STATE_MONEY_SITES)) {
      expect(parseSafeUrl(url, SOURCE_URL_MAX)).not.toBeNull();
    }
  });

  it("a state with a money scope has that scope's own site", () => {
    const states = stateScopes.filter(
      (s) => !s.scope.includes('-') && !TERRITORIES.includes(s.scope),
    );
    expect(states.length).toBeGreaterThan(0);
    for (const { scope, state_site_url } of states) {
      expect([scope, STATE_MONEY_SITES[scope]]).toEqual([scope, state_site_url]);
    }
  });

  it("every place's site is a page to read, never an export or a data file, on an official host", () => {
    const FILE = /\.(?:json|csv|tsv|xml|zip|xlsx?|geojson)(?:$|[?#])|\/resource\/|\/api\/|export/iu;
    const sites = [
      ...Object.entries(STATE_MONEY_SITES),
      ...stateScopes.map((s) => [s.scope, s.state_site_url ?? ''] as const),
    ];
    expect(sites.filter(([, url]) => url === '' || FILE.test(url))).toEqual([]);
    for (const { scope, state_site_url, official_hosts } of stateScopes) {
      const host = parseSafeUrl(state_site_url ?? '', SOURCE_URL_MAX)?.url.split('/')[2] ?? '';
      expect([scope, hostMatches(host, official_hosts ?? [])]).toEqual([scope, true]);
    }
  });

  it('a state held back by a decision is one of the states', () => {
    for (const state of STATE_MONEY_NOT_SHOWN) {
      expect(Object.keys(STATE_MONEY_SITES)).toContain(state);
    }
  });
});
