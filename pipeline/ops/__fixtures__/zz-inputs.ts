// Fixtures of the ops tests: register rows of the data files' forms and empty blocker inputs.
// Every host is under example.gov and every value is made up.
import type { OwnerSaveEntry } from '@citizenrun/shared';
import { CrawlRegistryEntrySchema } from '../../crawl/registry-schema.ts';
import type { CrawlRegistryEntry } from '../../crawl/registry-schema.ts';
import { SnapshotSourceSchema, SourceEntrySchema } from '../../lib/data-files.ts';
import type { SnapshotSource, SourceEntry } from '../../lib/data-files.ts';
import type { BlockerInputs } from '../blockers.ts';

export const NOW = new Date('2026-12-07T10:43:00.000Z');
export const TODAY = '2026-12-07';
/** The daily crawl's cron: the next fire after NOW is 2026-12-08 04:17 UTC. */
export const CRAWL_CRON = '17 4 * * *';
export const NEXT_CRAWL = '2026-12-08T04:17:00.000Z';

/** A `data/sources.yaml` row; every field not given is the plainest value. */
export function sourceRow(
  fields: Partial<Record<keyof SourceEntry, unknown>> & { id: string },
): SourceEntry {
  return SourceEntrySchema.parse({
    kind: 'adapter',
    name: `Fixture list ${fields.id}`,
    publisher: `Fixture publisher ${fields.id}`,
    url: `https://${fields.id}.example.gov/list`,
    terms_url: null,
    terms_read_on: null,
    basis: 'Public record.',
    licence_spdx: null,
    attribution: null,
    robots_checked_on: null,
    ci_status: 'unknown',
    notes: null,
    ...fields,
  });
}

/** A crawl registry entry on `host`. */
export function registryEntry(key: string, host: string, state = 'TN'): CrawlRegistryEntry {
  return CrawlRegistryEntrySchema.parse({
    key,
    state,
    name: `Fixture site ${key}`,
    site: `https://${host}/`,
    pages: [],
    listed_by: { source: 'fixture-list', page: 'https://list.example.gov/' },
    read_on: '2026-11-01',
    terms: { url: null, read_on: '2026-11-01', decision: 'no_terms_found' },
  });
}

export function snapshotSource(
  fields: Partial<Record<keyof SnapshotSource, unknown>> & { source: string },
): SnapshotSource {
  return SnapshotSourceSchema.parse({
    state: 'TN',
    always: true,
    recipe: { kind: 'get', url: 'https://archive.example.gov/file.csv' },
    ...fields,
  });
}

/** A stored save of the owner-saves index. */
export function ownerSave(
  fields: Partial<OwnerSaveEntry> & { save_id: string; item_id: string | null },
): OwnerSaveEntry {
  return {
    version: 1,
    folder: 'tn',
    name: 'fixture.pdf',
    sha256: 'a'.repeat(64),
    bytes: 10,
    content_type: 'application/pdf',
    saved_at: '2026-12-05T12:00:00.000Z',
    via: 'folder',
    seeded: null,
    seed_error: null,
    ...fields,
  };
}

/** Blocker inputs with nothing in them, at NOW. */
export function emptyInputs(fields: Partial<BlockerInputs> = {}): BlockerInputs {
  return {
    now: NOW,
    today: TODAY,
    sources: [],
    snapshotSources: [],
    termsDecisions: [],
    registry: [],
    crawlReports: [],
    crawlHosts: [],
    hostRegistry: null,
    fetchQueues: [],
    coverage: null,
    ownerItems: [],
    ownerSaves: null,
    crawlDailyCrons: [CRAWL_CRON],
    ...fields,
  };
}
