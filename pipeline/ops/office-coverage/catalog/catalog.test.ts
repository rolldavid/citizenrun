import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { env } from 'node:process';
import {
  BContactPointSchema,
  BDistrictRegistrationSchema,
  BDistrictSchema,
  BElectionSchema,
  BElectorContestSchema,
  BFilingTrackSchema,
  BFormSchema,
  BJurisdictionSchema,
  BOfficePastTermSchema,
  BOfficePayYearSchema,
  BOfficePowerSchema,
  BOfficeSchema,
  BOfficeholderSchema,
  BPersonFactSchema,
  BPersonSchema,
  BResultSchema,
} from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { classifyLeaves, entryFreshness, matchRank, unmappedByFamily } from './classify.ts';
import { CATALOG_ENTRIES, OWNERS } from './entries.ts';
import type { CatalogEntry } from './entries.ts';
import { buildManifest, isClean, manifestText, reconcileManifest } from './manifest.ts';
import type { ProjectionManifest } from './manifest.ts';
import { PROJECTION_FAMILIES, projectionLeaves } from './projection.ts';
import { REQUIREMENTS } from './requirements.ts';

const LEAVES = projectionLeaves();
const CLASSIFICATION = classifyLeaves(LEAVES, CATALOG_ENTRIES);

// The full bundle's tables an upstream `table.column` may name, by their row schemas.
const BUNDLE_COLUMNS: Readonly<Record<string, readonly string[]>> = Object.fromEntries(
  Object.entries({
    offices: BOfficeSchema,
    elections: BElectionSchema,
    filing_tracks: BFilingTrackSchema,
    officeholders: BOfficeholderSchema,
    results: BResultSchema,
    people: BPersonSchema,
    person_facts: BPersonFactSchema,
    jurisdictions: BJurisdictionSchema,
    districts: BDistrictSchema,
    district_registrations: BDistrictRegistrationSchema,
    office_powers: BOfficePowerSchema,
    office_past_terms: BOfficePastTermSchema,
    office_pay_years: BOfficePayYearSchema,
    forms: BFormSchema,
    elector_contests: BElectorContestSchema,
    contact_points: BContactPointSchema,
  }).map(([table, schema]) => [table, Object.keys(schema.shape)]),
);

// Upstreams that are not a bundle column: a rule, a data file, a bundle kind or a loaded fact.
const UPSTREAM_SOURCES = ['formula', 'data', 'rules', 'records', 'money', 'filings', 'worker'];

describe('the field catalog', () => {
  it('maps every leaf of the initial projection to exactly one entry', () => {
    expect(CLASSIFICATION.unmatched).toEqual([]);
    expect(CLASSIFICATION.ambiguous).toEqual([]);
    expect(CLASSIFICATION.leaves).toHaveLength(LEAVES.length);
  });

  it('has no entry that describes nothing, apart from proposed fields', () => {
    expect(CLASSIFICATION.unused).toEqual([]);
    const projectionKeys = new Set(LEAVES.map((leaf) => leaf.key));
    for (const entry of CATALOG_ENTRIES.filter((item) => item.leafClass === 'proposed')) {
      expect(
        entry.match.filter((pattern) => projectionKeys.has(pattern)),
        entry.id,
      ).toEqual([]);
      expect(entry.note, entry.id).not.toBeNull();
    }
  });

  it('gives every entry a unique id, an owner unless it is debt, and a note when it is debt', () => {
    const ids = CATALOG_ENTRIES.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const entry of CATALOG_ENTRIES) {
      if (entry.leafClass === 'unclassified') {
        expect(entry.owner, entry.id).toBeNull();
        expect(entry.note, entry.id).not.toBeNull();
      } else {
        expect(OWNERS, entry.id).toContain(entry.owner);
      }
    }
  });

  it('names only bundle columns that exist, or a declared kind of source', () => {
    const wrong: string[] = [];
    for (const entry of CATALOG_ENTRIES) {
      for (const upstream of entry.upstream) {
        const column = /^([a-z_]+)\.([a-z_0-9]+)$/.exec(upstream);
        if (column !== null) {
          if (!(BUNDLE_COLUMNS[column[1] ?? '']?.includes(column[2] ?? '') ?? false)) {
            wrong.push(`${entry.id} ${upstream}`);
          }
        } else if (
          !UPSTREAM_SOURCES.includes(upstream.split(':')[0] ?? '') ||
          !upstream.includes(':')
        ) {
          wrong.push(`${entry.id} ${upstream}`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it('gives every collected or derived entry an upstream and a freshness family', () => {
    for (const entry of CATALOG_ENTRIES.filter(
      (item) => item.leafClass === 'collected' || item.leafClass === 'derived',
    )) {
      if (entry.id.startsWith('proof.')) {
        continue; // the proof block takes its value's own upstream
      }
      expect(entry.upstream.length, entry.id).toBeGreaterThan(0);
      expect(entryFreshness(entry), entry.id).not.toBeNull();
    }
  });

  it('reads the family of a bundle column from the freshness targets', () => {
    const byId = new Map(CATALOG_ENTRIES.map((entry) => [entry.id, entry]));
    expect(entryFreshness(byId.get('track.dates') as CatalogEntry)).toBe('official_pages');
    expect(entryFreshness(byId.get('holder.tenure') as CatalogEntry)).toBe('holders');
    expect(entryFreshness(byId.get('holder.cash') as CatalogEntry)).toBe('money');
    expect(entryFreshness(byId.get('result.facts') as CatalogEntry)).toBe('results');
  });

  it('classifies the route leaves of an office page per track and the summary as a summary', () => {
    const entryOf = (path: string): string | undefined =>
      CLASSIFICATION.leaves.find((leaf) => leaf.path === path)?.entry;
    expect(entryOf('OfficeDetail.upcomingElections[].tracks[].feeCents')).toBe('track.fee');
    expect(entryOf('OfficeDetail.nextElectionDetail.tracks[].fieldMeta.feeCents')).toBe(
      'track.field-proof',
    );
    expect(entryOf('OfficeDetail.electorContests[].ballotAccess[].feeCents')).toBe('track.fee');
    expect(entryOf('OfficeSummary.filingFeeCents')).toBe('office.filing-summary');
    expect(entryOf('OfficeDetail.officeholders[].recordPointer.countedVotes')).toBe(
      'holder.record-pointer',
    );
    expect(entryOf('OfficeDetail.officeholders[].fundingPointer.cycle')).toBe(
      'holder.funding-pointer',
    );
    expect(entryOf('PersonDetail.funding.cycle')).toBe('holder.funding-pointer');
  });

  it('reports the debt of every family, including families with none', () => {
    const debt = unmappedByFamily(LEAVES, CLASSIFICATION);
    expect(debt.map((row) => row.family)).toEqual([...PROJECTION_FAMILIES]);
    for (const row of debt) {
      expect(row.leaves, row.family).toBeGreaterThan(0);
      expect(row.classified + row.unclassified, row.family).toBe(row.leaves);
      expect(row.unclassifiedPaths, row.family).toHaveLength(row.unclassified);
    }
  });

  it('counts a leaf only the fallback matches as its family’s debt', () => {
    const extra = {
      ...LEAVES[0],
      path: 'OfficeSummary.newField',
      shape: 'OfficeSummary.newField',
      key: 'OfficeSummary#newField',
      local: 'newField',
    } as (typeof LEAVES)[number];
    const leaves = [...LEAVES, extra];
    const classification = classifyLeaves(leaves, CATALOG_ENTRIES);
    expect(
      classification.leaves.find((leaf) => leaf.path === 'OfficeSummary.newField')?.entry,
    ).toBe('unclassified.pending');
    const explore = unmappedByFamily(leaves, classification).find(
      (row) => row.family === 'explore',
    );
    expect(explore?.unclassifiedPaths).toEqual(['OfficeSummary.newField']);
  });

  it('names an unmatched or tied key instead of guessing', () => {
    const without = CATALOG_ENTRIES.filter(
      (entry) => entry.id !== 'unclassified.pending' && entry.id !== 'track.fee',
    );
    expect(classifyLeaves(LEAVES, without).unmatched).toEqual(['FilingTrack#feeCents']);
    const twin = {
      ...(CATALOG_ENTRIES.find((entry) => entry.id === 'track.fee') as CatalogEntry),
      id: 'track.fee-twin',
    };
    expect(classifyLeaves(LEAVES, [...CATALOG_ENTRIES, twin]).ambiguous).toEqual([
      { key: 'FilingTrack#feeCents', entries: ['track.fee', 'track.fee-twin'] },
    ]);
  });
});

describe('matchRank', () => {
  it('prefers an exact key over a prefix, a longer prefix over a shorter, and any of those over the fallback', () => {
    const key = 'OfficeDetail#officeholders[].fieldMeta.since';
    expect(matchRank('OfficeDetail#officeholders[].fieldMeta.since', key)).toEqual([3, 31]);
    expect(matchRank('OfficeDetail#officeholders[].fieldMeta.**', key)).toEqual([2, 25]);
    expect(matchRank('OfficeDetail#officeholders[].**', key)).toEqual([2, 15]);
    expect(matchRank('OfficeDetail#**', key)).toEqual([1, 0]);
    expect(matchRank('**', key)).toEqual([0, 0]);
  });

  it('matches a prefix only at a step boundary and never another component', () => {
    expect(
      matchRank('OfficeDetail#officeholder.**', 'OfficeDetail#officeholders[].since'),
    ).toBeNull();
    expect(matchRank('OfficeSummary#title', 'OfficeDetail#title')).toBeNull();
    expect(matchRank('OfficeDetail#issues[].**', 'OfficeDetail#issues[]')).toEqual([2, 8]);
  });
});

describe('the requirements', () => {
  const projectionKeys = new Set(LEAVES.map((leaf) => leaf.key));
  const proposed = new Set(
    CATALOG_ENTRIES.filter((entry) => entry.leafClass === 'proposed').flatMap(
      (entry) => entry.match,
    ),
  );

  it('name only leaves the projection holds or the catalog proposes', () => {
    const missing = REQUIREMENTS.flatMap((requirement) =>
      [
        ...requirement.alternatives.flatMap((alternative) => alternative.leaves),
        ...requirement.whereStated,
      ]
        .filter((leaf) => !projectionKeys.has(leaf) && !proposed.has(leaf))
        .map((leaf) => `${requirement.id} ${leaf}`),
    );
    expect(missing).toEqual([]);
  });

  it('depend only on requirements listed before them, of their own dimension or a confirmed holder', () => {
    REQUIREMENTS.forEach((requirement, index) => {
      for (const dependency of requirement.dependsOn) {
        const at = REQUIREMENTS.findIndex((item) => item.id === dependency);
        expect(at, `${requirement.id} -> ${dependency}`).toBeGreaterThanOrEqual(0);
        expect(at, `${requirement.id} -> ${dependency}`).toBeLessThan(index);
        expect([requirement.dimension, 'holder'], requirement.id).toContain(
          REQUIREMENTS[at]?.dimension,
        );
      }
    });
  });

  it('keep the path to file and the holder, record, funding and support dimensions apart', () => {
    const dimensions = new Set(REQUIREMENTS.map((requirement) => requirement.dimension));
    expect(dimensions).toEqual(new Set(['run', 'holder', 'record', 'funding', 'support']));
    expect(
      REQUIREMENTS.filter((requirement) => requirement.countsTowardRoute).every(
        (requirement) => requirement.dimension === 'run',
      ),
    ).toBe(true);
  });
});

const GOLDEN_DIR = new URL('./__golden__/', import.meta.url);

/** The pinned manifest; written only by a run with UPDATE_GOLDEN=1 and read by hand before it is committed. */
function pinnedManifest(actual: string): ProjectionManifest {
  const file = new URL('projection-manifest.json', GOLDEN_DIR);
  if (env['UPDATE_GOLDEN'] === '1') {
    mkdirSync(GOLDEN_DIR, { recursive: true });
    writeFileSync(file, actual);
  }
  if (!existsSync(file)) {
    throw new Error(
      'Golden file projection-manifest.json is missing; run the test once with UPDATE_GOLDEN=1',
    );
  }
  return JSON.parse(readFileSync(file, 'utf8')) as ProjectionManifest; // the file is this test's own output
}

describe('the pinned manifest', () => {
  const current = buildManifest(CLASSIFICATION);

  it('matches the projection and the catalog, path by path', () => {
    const text = manifestText(current);
    const drift = reconcileManifest(pinnedManifest(text), current);
    expect(drift).toEqual({
      revisionChanged: false,
      rootsChanged: false,
      added: [],
      removed: [],
      changed: [],
    });
    expect(isClean(drift)).toBe(true);
    expect(readFileSync(new URL('projection-manifest.json', GOLDEN_DIR), 'utf8')).toBe(text);
  });

  it('holds shapes, kinds and entry ids only', () => {
    for (const line of current.leaves) {
      expect(line).toMatch(
        /^[A-Za-z0-9]+(\.[A-Za-z0-9]+[?~]*(\[\]~?|\{\})*[?~]*)+ [a-z|]+ [a-z0-9.-]+$/,
      );
    }
  });

  it('reports an added, a removed and a changed path between two manifests', () => {
    const pinned: ProjectionManifest = {
      catalogRevision: 1,
      roots: ['R'],
      leaves: ['R.a string x', 'R.b~ number y', 'R.c[].d? boolean z'],
    };
    const next: ProjectionManifest = {
      catalogRevision: 1,
      roots: ['R'],
      leaves: ['R.a~ string x', 'R.c[].d? boolean w', 'R.e string x'],
    };
    expect(reconcileManifest(pinned, next)).toEqual({
      revisionChanged: false,
      rootsChanged: false,
      added: ['R.e'],
      removed: ['R.b'],
      changed: [
        { path: 'R.a', fields: ['shape'] },
        { path: 'R.c[].d', fields: ['entry'] },
      ],
    });
  });
});
