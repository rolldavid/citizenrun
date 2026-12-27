// Census county adjacency lookup loaded synchronously on demand from `data/county-adjacency.json`.
// Used by directory unit matching when a place straddling a county line is listed under its
// neighboring county rather than its primary Census county.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { dataDir } from '../../lib/paths.ts';
import { placeKey } from '../../sources/corpus-charters.ts';

type CountyAdjacencyFile = {
  readonly names: Readonly<Record<string, string>>;
  readonly neighbors: Readonly<Record<string, readonly string[]>>;
};

type AdjacencyIndex = {
  readonly byStateAndKey: ReadonlyMap<string, readonly string[]>;
  readonly neighbors: ReadonlyMap<string, ReadonlySet<string>>;
};

const COUNTY_SUFFIX_RE =
  /\s+(?:county|parish|borough|census\s+area|municipality|city\s+and\s+borough|city\s+and\s+county|planning\s+region|city)$/iu;

function normalizeCountyLookupKey(raw: string): string {
  const cleaned = raw
    .replace(/\bst\.(?=\S)/giu, 'saint ')
    .replace(/\bst\.?\s+/giu, 'saint ')
    .replace(/\bste\.(?=\S)/giu, 'sainte ')
    .replace(/\bste\.?\s+/giu, 'sainte ')
    .replace(/\bmt\.(?=\S)/giu, 'mount ')
    .replace(/\bmt\.?\s+/giu, 'mount ')
    .replace(/\bft\.(?=\S)/giu, 'fort ')
    .replace(/\bft\.?\s+/giu, 'fort ')
    .replace(/^(?:the\s+)?(?:county|parish|borough)\s+of\s+/iu, '')
    .trim();
  const stripped = cleaned.replace(COUNTY_SUFFIX_RE, '').trim();
  return placeKey(stripped !== '' ? stripped : cleaned);
}

let cached: AdjacencyIndex | null = null;

function loadIndex(): AdjacencyIndex {
  if (cached !== null) return cached;
  const raw = readFileSync(join(dataDir(), 'county-adjacency.json'), 'utf8');
  const parsed = JSON.parse(raw) as CountyAdjacencyFile;

  const byStateAndKey = new Map<string, string[]>();
  const addKey = (state: string, key: string, geoid: string): void => {
    if (key === '') return;
    const composite = `${state}|${key}`;
    const existing = byStateAndKey.get(composite);
    if (existing === undefined) {
      byStateAndKey.set(composite, [geoid]);
    } else if (!existing.includes(geoid)) {
      existing.push(geoid);
    }
  };

  for (const [geoid, label] of Object.entries(parsed.names)) {
    const commaIdx = label.lastIndexOf(',');
    if (commaIdx === -1) continue;
    const namePart = label.slice(0, commaIdx).trim();
    const state = label
      .slice(commaIdx + 1)
      .trim()
      .toUpperCase();
    if (state.length !== 2) continue;
    // Register both the bare county key (e.g. "bossier") and the full name key (e.g. "charlescity").
    addKey(state, normalizeCountyLookupKey(namePart), geoid);
    addKey(state, placeKey(namePart), geoid);
  }

  const neighbors = new Map<string, ReadonlySet<string>>();
  for (const [geoid, list] of Object.entries(parsed.neighbors)) {
    neighbors.set(geoid, new Set(list));
  }

  cached = { byStateAndKey, neighbors };
  return cached;
}

/** Returns all 5-digit county/equivalent GEOIDs matching `(state, rawCounty)` in the Census file. */
export function countyGeoidsFor(state: string, rawCounty: string): readonly string[] {
  const st = state.trim().toUpperCase();
  const trimmed = rawCounty.trim();
  if (st.length !== 2 || trimmed === '') return [];
  const { byStateAndKey } = loadIndex();
  const norm = normalizeCountyLookupKey(trimmed);
  const direct = byStateAndKey.get(`${st}|${norm}`);
  if (direct !== undefined && direct.length > 0) return direct;
  return byStateAndKey.get(`${st}|${placeKey(trimmed)}`) ?? [];
}

/** True when two 5-digit county GEOIDs are identical or share a border in the Census adjacency file. */
export function areCountiesAdjacentOrSame(geoA: string, geoB: string): boolean {
  if (geoA === geoB) return true;
  const { neighbors } = loadIndex();
  return neighbors.get(geoA)?.has(geoB) === true;
}
