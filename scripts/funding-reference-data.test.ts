// The money logic's code tables against the reference files they copy: the Form 3L thresholds,
// and the agency each state money scope names through the source credits.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SOURCE_CREDITS } from '@citizenrun/shared';
import { FORM3L_THRESHOLD_CENTS_BY_YEAR, stateAgencyName } from '@citizenrun/shared/funding';
import { hostMatches } from '@citizenrun/shared/record';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { z } from 'zod';
import { repoRoot } from './lib/repo-root.ts';

const ThresholdsSchema = z.array(
  z.object({ year: z.number().int(), threshold_cents: z.number().int() }).strict(),
);
const ScopesSchema = z.array(
  z.object({ scope: z.string(), official_hosts: z.array(z.string()).optional() }).loose(),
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
