import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { NO_FETCHER } from '../../../lib/runner.ts';
import { fixtureContext } from '../../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import { NON_SEATING_PARTY_FEEDERS, READERS as IL_READERS, loadIlCountyPartyLookup } from './il.ts';
import { evaluateTxSosUnlistedPrecinctChairs } from './tx.ts';

const PIPELINE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SOURCES_ROOT = join(PIPELINE_ROOT, 'sources');
const CLI_ENTRY = join(PIPELINE_ROOT, 'cli.ts');

const IMPORT_RE = /(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/gu;
const LOADER_EXPORT_RE =
  /export\s+(?:async\s+)?(?:function|const)\s+(?:load|fetch|read|parse|discover|extract|run|resolve|classify)[A-Za-z0-9_]*/u;

/**
 * Source modules that are intentionally not yet reachable from `pipeline/cli.ts`:
 * - standalone capture scripts under `sources/states/*-capture.ts`
 * - offline tools / test helpers / ops-only modules
 * - parser modules awaiting a live runner or source target list
 *
 * Every entry here must have a documented reason and must be removed as soon as a live caller
 * reaches it from `pipeline/cli.ts`.
 */
const ALLOWED_UNCALLED_SOURCES: Readonly<Record<string, string>> = {
  // Standalone top-level / sub-package source modules awaiting live runner or target registration
  'sources/acs-demographics.ts': 'offline demographics enrichment loader',
  'sources/civicplus-meetings.ts': 'CivicPlus RSS calendar parser awaiting meetings runner',
  'sources/fec-raw/redact.ts': 'test/redaction helper used by testing/money-redact.ts',
  'sources/federal-url-discovery.ts': 'federal SAM/EPA URL discovery helper',
  'sources/foia-generic.ts': 'generic FOIA YAML mapping parser',
  'sources/legislature-start-years.ts': 'legislature member start-year lookup helper',
  'sources/municode-peak.ts': 'Municode/Granicus Peak meeting platform reader',
  'sources/openelections.ts': 'OpenElections archive reader helper',
  'sources/openstates-dump/testing-dump.ts': 'test fixture builder for OpenStates dumps',
  'sources/pay/senate-salaries.ts': 'state senate salary table parser',
  'sources/registers/or-voting-districts.ts':
    'Oregon voting districts register loader awaiting base-stage hook',
  // State local roster helpers and non-seating lookup tables
  'sources/state-local-rosters/in-party-lookup.ts':
    'non-seating IN party lookup feeder (in.gov terms restrict live fetch)',
  'sources/state-local-rosters/ny-uncontested.ts':
    'NY Election Law 6-160(2) parser awaiting county board lists',
  'sources/state-local-rosters/pa-council-review.ts': 'offline PA council review helper',
  'sources/state-local-rosters/tx-askted.ts':
    'TX AskTED reader used by ops/collection/tx-boards.ts',
  // State results parsers awaiting StateResultsSource registration
  'sources/state-results/oh-no-candidates.ts':
    'OH no-candidate vacancy helper awaiting StateResultsSource integration',
  // Standalone state finance capture scripts
  'sources/states/ar-sos-capture.ts': 'standalone state capture CLI script',
  'sources/states/az-sos-capture.ts': 'standalone state capture CLI script',
  'sources/states/ca-calaccess-capture.ts': 'standalone state capture CLI script',
  'sources/states/ca-laethics-capture.ts': 'standalone state capture CLI script',
  'sources/states/ca-sfethics-capture.ts': 'standalone state capture CLI script',
  'sources/states/co-tracer-capture.ts': 'standalone state capture CLI script',
  'sources/states/dc-ocf-capture.ts': 'standalone state capture CLI script',
  'sources/states/ia-ecdb-capture.ts': 'standalone state capture CLI script',
  'sources/states/ks-sos-capture.ts': 'standalone state capture CLI script',
  'sources/states/ky-kref-capture.ts': 'standalone state capture CLI script',
  'sources/states/la-ethics-capture.ts': 'standalone state capture CLI script',
  'sources/states/ma-ocpf-capture.ts': 'standalone state capture CLI script',
  'sources/states/mn-cfb-capture.ts': 'standalone state capture CLI script',
  'sources/states/nc-sbe-cf-capture.ts': 'standalone state capture CLI script',
  'sources/states/nd-sos-capture.ts': 'standalone state capture CLI script',
  'sources/states/ny-boe-capture.ts': 'standalone state capture CLI script',
  'sources/states/ny-nyccfb-capture.ts': 'standalone state capture CLI script',
  'sources/states/pa-dos-capture.ts': 'standalone state capture CLI script',
  'sources/states/pr-oce.ts': 'PR OCE gifts parser awaiting finance stage hook',
  'sources/states/tx-tec-capture.ts': 'standalone state capture CLI script',
  'sources/states/ut-ltgov-capture.ts': 'standalone state capture CLI script',
  'sources/states/va-elect-capture.ts': 'standalone state capture CLI script',
  'sources/states/vt-sos-capture.ts': 'standalone state capture CLI script',
  'sources/states/wa-pdc-capture.ts': 'standalone state capture CLI script',
  'sources/states/wi-ethics-capture.ts': 'standalone state capture CLI script',
  'sources/states/wy-sos-capture.ts': 'standalone state capture CLI script',
};

function walkTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === '__fixtures__') continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...walkTsFiles(full));
    } else if (
      entry.endsWith('.ts') &&
      !entry.endsWith('.test.ts') &&
      !entry.endsWith('.fixtures.ts')
    ) {
      out.push(full);
    }
  }
  return out;
}

function resolveImport(fromFile: string, specifier: string): string | null {
  if (!specifier.startsWith('.')) return null;
  const raw = resolve(dirname(fromFile), specifier);
  const candidates = raw.endsWith('.ts')
    ? [raw]
    : raw.endsWith('.js')
      ? [raw.slice(0, -3) + '.ts', raw]
      : [raw + '.ts', join(raw, 'index.ts')];
  for (const candidate of candidates) {
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // continue
    }
  }
  return null;
}

function reachableFromCli(): Set<string> {
  const visited = new Set<string>([CLI_ENTRY]);
  const queue: string[] = [CLI_ENTRY];
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined) break;
    const text = readFileSync(current, 'utf8');
    IMPORT_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = IMPORT_RE.exec(text)) !== null) {
      const spec = match[1];
      if (spec === undefined) continue;
      const target = resolveImport(current, spec);
      if (target !== null && !visited.has(target)) {
        visited.add(target);
        queue.push(target);
      }
    }
  }
  return visited;
}

describe('pipeline source reader reachability from cli.ts', () => {
  const reachable = reachableFromCli();
  const sourceFiles = walkTsFiles(SOURCES_ROOT);

  it('reaches every finished source reader outside the explicit allowlist', () => {
    const uncalled: string[] = [];
    for (const file of sourceFiles) {
      const rel = relative(PIPELINE_ROOT, file).replaceAll('\\', '/');
      if (reachable.has(file)) continue;
      if (rel in ALLOWED_UNCALLED_SOURCES) continue;
      const text = readFileSync(file, 'utf8');
      if (LOADER_EXPORT_RE.test(text)) {
        uncalled.push(rel);
      }
    }
    expect(uncalled.sort()).toEqual([]);
  });

  it('keeps the uncalled-sources allowlist free of stale or already-wired entries', () => {
    const stale: string[] = [];
    for (const rel of Object.keys(ALLOWED_UNCALLED_SOURCES)) {
      const full = join(PIPELINE_ROOT, rel);
      let exists = false;
      try {
        exists = statSync(full).isFile();
      } catch {
        exists = false;
      }
      if (!exists || reachable.has(full)) {
        stale.push(rel);
      }
    }
    expect(stale.sort()).toEqual([]);
  });

  it('reaches Wisconsin town caucus and all newly wired readers from cli.ts', () => {
    const required = [
      'sources/wi-town-caucus.ts',
      'sources/state-local-rosters/wi-wrda-registers.ts',
      'sources/state-local-rosters/il-county-boards.ts',
      'sources/state-local-rosters/il-ptax1175-assessors.ts',
      'sources/state-local-rosters/wild-apricot-county-rosters.ts',
      'sources/state-local-rosters/mn-town-results.ts',
      'sources/state-local-rosters/mn-rice-town-candidates.ts',
      'sources/state-local-rosters/fl-enr-party-rosters.ts',
      'sources/state-local-rosters/tn-local-boards.ts',
      'sources/state-local-rosters/in-enr-school-boards.ts',
      'sources/navajo-chapters.ts',
      'sources/audit-rosters/nc-lgc-audits.ts',
      'sources/audit-rosters/fac-single-audits.ts',
      'sources/state-results/vt-justice-seats.ts',
      'sources/state-results/contest-maps/vi.ts',
      'sources/nj-elec-municipal.ts',
      'sources/clarity-discover.ts',
      'sources/bia-tribal-leaders.ts',
      'sources/tribal-councils.ts',
      'sources/state-local-rosters/ca-alameda-yolo.ts',
      'sources/state-local-rosters/pr-municipal-legislatures.ts',
      'sources/state-local-rosters/tx-esd-gcd-rosters.ts',
      'sources/state-results/pa-writein-acceptance.ts',
      'sources/bond-official-statements.ts',
      'sources/state-local-rosters/nd-newspaper-notices.ts',
      'sources/state-local-rosters/mn-dotgov-town-pages.ts',
      'sources/state-local-rosters/ok-swoda-directory.ts',
      'sources/state-local-rosters/wi-psc-utility-reports.ts',
      'sources/state-local-rosters/wv-municipal-vote-articles.ts',
      'sources/audit-rosters/fl-auditor-municipal.ts',
      'sources/state-local-rosters/ca-cdiac-bond-statements.ts',
      'sources/state-local-rosters/mo-oath-news.ts',
      'sources/state-local-rosters/sc-scsba-board-facts.ts',
      'sources/state-local-rosters/small-public-rosters.ts',
      'sources/boardbook.ts',
      'sources/state-local-rosters/ks-budget-files.ts',
      'sources/audit-rosters/ok-school-audits.ts',
      'sources/state-local-rosters/mn-lbae-training.ts',
      'sources/state-local-rosters/nj-fire-district-sites.ts',
      'sources/audit-rosters/wv-sao-audits.ts',
      'sources/state-local-rosters/ar-local-sites.ts',
      'sources/state-local-rosters/az-pima-schools.ts',
      'sources/state-local-rosters/wi-county-boards.ts',
      'sources/finance/ne-summary.ts',
      'sources/state-results/mp-cec.ts',
      'sources/state-results/pr-cee.ts',
      'sources/fl-local-election-calendar.ts',
      'sources/state-local-rosters/oh-franklin-2027-schedule.ts',
      'sources/state-local-rosters/pa-election-board-acceptance.ts',
      'sources/state-local-rosters/il-lrseis-filers.ts',
      'sources/state-local-rosters/in-gateway-100r.ts',
      'sources/state-local-rosters/fl-soil-reviews.ts',
      'sources/state-local-rosters/ne-omaha-schools.ts',
      'sources/state-results/party-precinct-shared.ts',
      'sources/state-results/tn-county-canvass.ts',
      'sources/state-results/tx-az-2024-county-canvass.ts',
      'sources/boston-roll-calls.ts',
      'sources/ca-local-votes.ts',
      'sources/chicago-clerk.ts',
      'sources/wi-veto-messages.ts',
      'sources/ipeds-hd.ts',
      'sources/state-local-rosters/il-county-party-lookup.ts',
      'sources/state-local-rosters/tx-sos-unlisted.ts',
      'sources/registration/nc-vip.ts',
    ];
    for (const rel of required) {
      expect(reachable.has(join(PIPELINE_ROOT, rel)), rel).toBe(true);
    }
  });

  it('wires il-county-party-lookup strictly as a non-seating party feeder that handles failures safely', async () => {
    expect(IL_READERS.some(([key]) => key === 'il-county-party-lookup')).toBe(false);
    expect(NON_SEATING_PARTY_FEEDERS.map(([key]) => key)).toEqual(['il-county-party-lookup']);

    const ctx = fixtureContext({
      bucket: createMemoryBucket(),
      fetcher: NO_FETCHER,
      now: new Date('2026-12-29T00:00:00.000Z'),
    });
    const res = await loadIlCountyPartyLookup(ctx);
    expect(res.kind).toBe('failed');
    expect(res.partyRows).toEqual([]);
  });

  it('wires tx-sos-unlisted guard cleanly for short exports and valid unlisted derivations', () => {
    const mapPrecincts = new Map<string, readonly string[]>([['48201', ['0001', '0002']]]);
    const shortRes = evaluateTxSosUnlistedPrecinctChairs({
      stateRows: [
        { countyFips: '48201', party: 'democratic', precinctLabel: '1', chairName: 'Ada Example' },
      ],
      mapPrecinctsByCounty: mapPrecincts,
      asOf: '2026-12-29',
    });
    expect(shortRes.kind).toBe('short_export');

    const okRes = evaluateTxSosUnlistedPrecinctChairs({
      stateRows: [
        { countyFips: '48201', party: 'democratic', precinctLabel: '1', chairName: 'Ada Example' },
      ],
      mapPrecinctsByCounty: mapPrecincts,
      asOf: '2026-12-29',
      minTotalRows: 1,
    });
    expect(okRes.kind).toBe('ok');
    if (okRes.kind === 'ok') {
      expect(okRes.unlisted).toHaveLength(1);
      expect(okRes.unlisted[0]?.precinctLabel).toBe('0002');
      expect(okRes.unlisted[0]?.statement).toBe('The state list names no chair as of 2026-12-29');
      expect(okRes.unknownCountyParties).toEqual(['48201:republican']);
    }
  });
});
