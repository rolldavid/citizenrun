import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import { PIPELINE_STATES } from '../../lib/states.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { FetchResult, Fetcher } from '../../lib/fetch/types.ts';
import { localOnlySources } from '../local-only.ts';
import { FilingFetchError } from '../types.ts';
import type { AdapterContext, ParseContext } from '../types.ts';
import { CLASS_C_STATES, CRAWL_NOTICE_ADAPTERS } from './crawl-notices/adapter.ts';
import {
  DuplicateAdapterError,
  FILING_ADAPTERS,
  FINANCE_REGISTRATION_IDS,
  OPT_IN_FILING_ADAPTERS,
  adapterById,
  buildFilingRegistry,
  loadFilingRegistry,
  optInAdapterById,
} from './index.ts';
import { parseTableAdapterConfig } from './table/config.ts';

/** True when the source's folder holds an adapter: a source with no list has none (no registry entry). */
function built(id: string): boolean {
  return existsSync(new URL(`./${id}/adapter.ts`, import.meta.url));
}

const ids = FILING_ADAPTERS.map((adapter) => adapter.id);

/** The notice adapters of the fragmented states (8.8): built from stage 6's candidates, no list of their own. */
const NOTICE_IDS: readonly string[] = CLASS_C_STATES.map(
  (state) => `${state.toLowerCase()}-notices`,
);
const NOTICES: ReadonlySet<string> = new Set(NOTICE_IDS);

/** The registered ids that read a list of their own. */
const listIds = ids.filter((id) => !NOTICES.has(id));

/** The state units with a registered list: the pilot states (D-080), California, Tennessee, Utah, the District of Columbia and West Virginia, Colorado, Montana, Nebraska and New Hampshire (owner-saved copies), Idaho, Maryland, Missouri and New Mexico, New Jersey and South Carolina, Kentucky, Oklahoma, North Dakota, Florida, Kansas and Alaska, and Vermont, Wyoming and Delaware; and the class (c) states' notice adapters. */
const UNIT_STATES: ReadonlySet<string> = new Set([
  'AK',
  'AL',
  'AR',
  'AZ',
  'CA',
  'CO',
  'CT',
  'DC',
  'DE',
  'FL',
  'GA',
  'HI',
  'IA',
  'ID',
  'IL',
  'IN',
  'KS',
  'KY',
  'LA',
  'MA',
  'MD',
  'ME',
  'MI',
  'MN',
  'MO',
  'MS',
  'MT',
  'NC',
  'ND',
  'NE',
  'NH',
  'NJ',
  'NM',
  'NV',
  'NY',
  'OH',
  'OK',
  'PA',
  'RI',
  'SC',
  'SD',
  'TN',
  'TX',
  'UT',
  'VA',
  'VT',
  'WA',
  'WI',
  'WV',
  'WY',
]);

async function countyEntries(): Promise<readonly SourceEntry[]> {
  return (await loadSources()).filter(
    (entry) => entry.kind === 'adapter' && entry.county_geoid !== undefined,
  );
}

describe('the filing adapter registry', () => {
  it('registers every source once', async () => {
    expect(ids).toEqual([...ids].sort());
    expect(new Set(ids).size).toBe(ids.length);
    const usableCounties = (await countyEntries())
      .filter((entry) => entry.id.startsWith('tx-') && entry.adapter !== 'none')
      .map((entry) => entry.id);
    const expected = new Set([
      'ak-apoc-registrations',
      'ak-elections',
      'al-fcpa-finance',
      'ar-sos-finance',
      'ca-sos',
      'co-denver-candidates',
      'co-sos',
      'co-tracer-candidates',
      'ct-seec-finance',
      'dc-boe-anc',
      'dc-boe-general',
      'dc-boe-special-2027',
      'de-elections-general',
      'de-elections-primary',
      'de-elections-school-board',
      'fec',
      'fec-f2',
      'fl-elections',
      'ga-fulton-qualifying',
      'hi-csc-finance',
      'hi-honolulu-2027',
      'ia-ecdb-finance',
      'id-sos',
      'id-sunshine-candidates',
      'il-county-2027',
      'il-sbe-finance',
      'in-can17',
      'in-sos',
      'ks-sos',
      'ky-sos',
      'ky-sos-statewide',
      'la-parish',
      ...(built('la-sos') ? ['la-sos'] : []),
      'ma-ocpf-finance',
      'md-sbe-local',
      'md-sbe-statewide',
      'me-ethics-finance',
      'me-limington-2027',
      'me-penobscot-2027',
      'mn-cfb-finance',
      'mo-county-filings',
      'mo-jackson-independence-2027',
      'mo-scott-sikeston-2027',
      'mo-sos',
      'mo-springfield-2027',
      'mo-st-louis-2027',
      'mo-wildwood-2027',
      'mt-school-2027',
      'mt-sos',
      ...(built('nc-sbe') ? ['nc-sbe'] : []),
      'nd-sos',
      'ne-sos',
      'nh-sos',
      'nh-town-filings-2027',
      'nj-sos',
      'nm-sos',
      'nv-clark-candidates',
      'nv-washoe',
      'ny-boe-finance',
      'ny-onondaga-petitions',
      'nyc-cfb-candidates',
      'oh-cnm',
      'ok-filings',
      'ok-sbe',
      'pa-phila-boe-candidates',
      'ri-cf-finance',
      'sc-ec',
      'sd-sos',
      ...(built('tn-sos') ? ['tn-sos'] : []),
      ...usableCounties,
      'tx-county-local',
      // The Ethics Commission's filer index is read once, by tx-finance (two sources of one file
      // would give each registration two rows).
      'tx-finance',
      ...(built('tx-sos') ? ['tx-sos'] : []),
      ...(built('ut-ltgov') ? ['ut-ltgov'] : []),
      'va-elections',
      'vt-sos',
      'vt-sos-primary-election',
      'vt-town-filings-2027',
      'wa-finance',
      ...(built('wa-sos') ? ['wa-sos'] : []),
      'wi-local-2027',
      'wv-sos',
      'wy-sos',
      'wy-sos-primary-election',
      ...NOTICE_IDS,
    ]);
    expect(new Set(ids)).toEqual(expected);
    for (const id of ids) {
      expect(adapterById(id)?.id).toBe(id);
    }
    expect(adapterById('zz-not-registered')).toBeNull();
  });

  it('registers ok-filings in the scheduled registry with local office coverage', () => {
    expect(OPT_IN_FILING_ADAPTERS).toEqual([]);
    expect(optInAdapterById('ok-filings')).toBeNull();
    expect(adapterById('ok-filings')?.state).toBe('OK');
    expect(adapterById('ok-filings')?.coversLocalOffices).toBe(true);
    expect(ids).toContain('ok-filings');
  });

  it('no source on the no-list path is registered', () => {
    for (const id of ['nc-sbe', 'wa-sos', 'la-sos', 'tx-sos']) {
      if (!built(id)) {
        expect(ids, id).not.toContain(id);
      }
    }
  });

  it('registers every notice adapter once, sorted', async () => {
    expect(NOTICE_IDS).toEqual([
      'az-notices',
      'ca-notices',
      'ct-notices',
      'fl-notices',
      'ga-notices',
      'il-notices',
      'mi-notices',
      'mo-notices',
      'ms-notices',
      'nj-notices',
      'oh-notices',
      'pa-notices',
      'wi-notices',
    ]);
    const registered = ids.filter((id) => NOTICES.has(id));
    expect(registered).toEqual([...NOTICE_IDS]);
    expect(registered).toEqual([...registered].sort());
    expect(CRAWL_NOTICE_ADAPTERS.map((adapter) => adapter.id)).toEqual([...NOTICE_IDS]);
    // Each sits at its sorted place among the others: Arizona after Alaska's, Alabama's, and
    // Arkansas's lists, Florida's after its list, Wisconsin before West Virginia.
    expect(ids[0]).toBe('ak-apoc-registrations');
    expect(ids[1]).toBe('ak-elections');
    expect(ids[2]).toBe('al-fcpa-finance');
    expect(ids[3]).toBe('ar-sos-finance');
    expect(ids[4]).toBe('az-notices');
    expect(ids.indexOf('fl-notices')).toBe(ids.indexOf('fl-elections') + 1);
    expect(ids.indexOf('ca-notices')).toBe(ids.indexOf('ca-sos') - 1);
    expect(ids.indexOf('nj-notices')).toBe(ids.indexOf('nj-sos') - 1);
    expect(ids.indexOf('wi-notices')).toBe(ids.indexOf('wv-sos') - 1);
    const byId = new Map((await loadSources()).map((entry) => [entry.id, entry]));
    for (const id of NOTICE_IDS) {
      const adapter = adapterById(id);
      expect(adapter, id).toMatchObject({
        class: 'fragmented',
        conditional: false,
        coversLocalOffices: true,
        state: id.slice(0, 2).toUpperCase(),
      });
      // The county and municipal election offices' own sites are its hosts (8.8).
      const entry = byId.get(id);
      expect(entry?.kind, id).toBe('crawl_host');
      expect(entry?.state, id).toBe(adapter?.state);
      expect(entry?.cadence, id).toBe('hourly_in_filing_window');
      expect(entry?.adapter, id).toBeUndefined();
    }
  });

  it('every registered adapter has a terms entry', async () => {
    const byId = new Map((await loadSources()).map((entry) => [entry.id, entry]));
    expect(ids).toContain('ca-sos');
    for (const id of [
      'dc-boe-anc',
      'dc-boe-general',
      'dc-boe-special-2027',
      'wv-sos',
      'id-sos',
      'md-sbe-local',
      'md-sbe-statewide',
      'mo-sos',
      'nm-sos',
      'nj-sos',
      'sc-ec',
      'ky-sos',
      'ky-sos-statewide',
      'ok-sbe',
      'nd-sos',
      'fl-elections',
      'ks-sos',
      'ak-elections',
      'vt-sos',
      'vt-sos-primary-election',
      'vt-town-filings-2027',
      'wy-sos',
      'wy-sos-primary-election',
      'de-elections-general',
      'de-elections-primary',
      'de-elections-school-board',
    ]) {
      expect(ids).toContain(id);
    }
    // A notice adapter fetches nothing: each county or municipal host's robots.txt is read at each
    // request of the crawl (7.1 rule 1), so its entry records no single terms page.
    for (const id of listIds) {
      const entry = byId.get(id);
      expect(entry, id).toBeDefined();
      expect(entry?.terms_url, id).not.toBeNull();
      expect(entry?.terms_read_on, id).not.toBeNull();
      expect(entry?.adapter, id).toBeUndefined();
    }
  });

  it('no source recorded as not read is registered', async () => {
    const none = (await loadSources()).filter((entry) => entry.adapter === 'none');
    const noneIds = none.map((entry) => entry.id);
    // Ohio's host refused automation; Illinois's Board is a crawl host with no filing adapter.
    expect(noneIds).toContain('oh-sos');
    expect(none.find((entry) => entry.id === 'oh-sos')?.reason).toBe('blocked');
    // Pennsylvania's database answered a challenge; Hawaii's terms note is recorded while its adapter remains pending.
    expect(none.find((entry) => entry.id === 'pa-dos')?.reason).toBe('blocked');
    const hiEntry = (await loadSources()).find((entry) => entry.id === 'hi-elections');
    expect(hiEntry?.schedule).toBeDefined();
    expect(hiEntry?.schedule !== undefined && 'none' in hiEntry.schedule).toBe(true);
    // Massachusetts's and New York's lists answered a challenge.
    expect(none.find((entry) => entry.id === 'ma-sos')?.reason).toBe('blocked');
    expect(none.find((entry) => entry.id === 'ny-sbe')?.reason).toBe('blocked');
    for (const entry of none) {
      expect(ids, entry.id).not.toContain(entry.id);
    }
    // County adapters read county boards, never the refused statewide SOS lists.
    expect(listIds).not.toContain('oh-sos');
    expect(listIds).not.toContain('nv-sos');
    // MA, NY, AL, HI, ME, and RI now read open campaign-finance registrations, never the refused SOS lists.
    expect(listIds).not.toContain('ma-sos');
    expect(listIds).not.toContain('ny-sbe');
    expect(listIds).not.toContain('hi-elections');
    expect(listIds).not.toContain('ri-sos');
    // Georgia's, Iowa's, Nevada's and Arizona's lists answered a challenge.
    for (const id of ['ga-sos', 'ia-sos', 'nv-sos', 'az-sos']) {
      expect(none.find((entry) => entry.id === id)?.reason, id).toBe('blocked');
    }
    // Oregon's and Arkansas's lists could not be copied by the pipeline, Alabama's certifications are
    // scanned pages and Wisconsin's list answered a challenge.
    expect(none.find((entry) => entry.id === 'or-sos')?.reason).toBe('not_reachable');
    expect(none.find((entry) => entry.id === 'ar-sos')?.reason).toBe('not_reachable');
    for (const id of ['al-sos-democratic', 'al-sos-republican', 'al-sos-independent']) {
      expect(none.find((entry) => entry.id === id)?.reason, id).toBe('pdf_only');
    }
    expect(none.find((entry) => entry.id === 'wi-elections')?.reason).toBe('blocked');
    // Michigan's list answered a challenge.
    expect(none.find((entry) => entry.id === 'mi-sos')?.reason).toBe('blocked');
    // Connecticut publishes no current statewide list; Rhode Island's search answered a challenge.
    expect(none.find((entry) => entry.id === 'ct-sos')?.reason).toBe('no_list');
    expect(none.find((entry) => entry.id === 'ri-sos')?.reason).toBe('blocked');
    expect(listIds).not.toContain('nv-sos');
    expect(listIds).not.toContain('wi-elections');
    for (const prefix of ['az-', 'or-', 'mi-']) {
      expect(
        listIds.some((id) => id.startsWith(prefix)),
        prefix,
      ).toBe(false);
    }
  });

  it('classes follow the source table', () => {
    const expected: Readonly<Record<string, string>> = {
      'ca-sos': 'fragmented',
      'nc-sbe': 'single_file',
      'va-elections': 'single_file',
      fec: 'single_file',
      'fec-f2': 'single_file',
      'tx-finance': 'single_file',
      'wa-finance': 'single_file',
      'il-county-2027': 'fragmented',
      'il-sbe-finance': 'single_file',
      'al-fcpa-finance': 'single_file',
      'hi-csc-finance': 'single_file',
      'ma-ocpf-finance': 'single_file',
      'me-ethics-finance': 'single_file',
      'ny-boe-finance': 'single_file',
      'ny-onondaga-petitions': 'single_file',
      'nyc-cfb-candidates': 'single_file',
      'nv-washoe': 'single_file',
      'ri-cf-finance': 'single_file',
      'wa-sos': 'form_driven',
      'la-parish': 'form_driven',
      'la-sos': 'form_driven',
      'tx-sos': 'fragmented',
      'tn-sos': 'fragmented',
      'ut-ltgov': 'fragmented',
      'co-denver-candidates': 'single_file',
      'co-sos': 'single_file',
      'co-tracer-candidates': 'single_file',
      'ne-sos': 'single_file',
      'mt-sos': 'form_driven',
      'nh-sos': 'fragmented',
      'dc-boe-anc': 'single_file',
      'dc-boe-general': 'single_file',
      'dc-boe-special-2027': 'single_file',
      'wv-sos': 'form_driven',
      'id-sos': 'fragmented',
      'id-sunshine-candidates': 'form_driven',
      'md-sbe-local': 'single_file',
      'md-sbe-statewide': 'single_file',
      'mo-county-filings': 'fragmented',
      'mo-jackson-independence-2027': 'single_file',
      'mo-scott-sikeston-2027': 'single_file',
      'hi-honolulu-2027': 'single_file',
      'me-limington-2027': 'single_file',
      'me-penobscot-2027': 'single_file',
      'mo-sos': 'fragmented',
      'mo-springfield-2027': 'single_file',
      'mo-st-louis-2027': 'single_file',
      'mo-wildwood-2027': 'single_file',
      'mt-school-2027': 'single_file',
      'nh-town-filings-2027': 'single_file',
      'nm-sos': 'fragmented',
      'nv-clark-candidates': 'form_driven',
      'nj-sos': 'fragmented',
      'oh-cnm': 'single_file',
      'pa-phila-boe-candidates': 'single_file',
      'sc-ec': 'fragmented',
      'tx-county-local': 'single_file',
      'ky-sos': 'form_driven',
      'ky-sos-statewide': 'form_driven',
      'ok-sbe': 'fragmented',
      'nd-sos': 'fragmented',
      'fl-elections': 'fragmented',
      'ga-fulton-qualifying': 'single_file',
      'ks-sos': 'fragmented',
      'ak-apoc-registrations': 'single_file',
      'ak-elections': 'fragmented',
      'ar-sos-finance': 'single_file',
      'ct-seec-finance': 'single_file',
      'ia-ecdb-finance': 'single_file',
      'in-sos': 'single_file',
      'mn-cfb-finance': 'single_file',
      'sd-sos': 'form_driven',
      'vt-sos': 'fragmented',
      'vt-sos-primary-election': 'fragmented',
      'vt-town-filings-2027': 'single_file',
      'wy-sos': 'fragmented',
      'wy-sos-primary-election': 'fragmented',
      'de-elections-general': 'fragmented',
      'de-elections-primary': 'fragmented',
      'de-elections-school-board': 'fragmented',
      'wi-local-2027': 'fragmented',
      ...Object.fromEntries(NOTICE_IDS.map((id) => [id, 'fragmented'])),
    };
    for (const [id, adapterClass] of Object.entries(expected)) {
      const adapter = adapterById(id);
      if (adapter !== null) {
        expect(adapter.class, id).toBe(adapterClass);
      }
    }
    expect(adapterById('ca-sos')?.class).toBe('fragmented');
    expect(adapterById('ca-sos')?.coversLocalOffices).toBe(false);
    for (const id of [
      'id-sos',
      'md-sbe-local',
      'md-sbe-statewide',
      'mo-sos',
      'nm-sos',
      'nj-sos',
      'sc-ec',
      'ky-sos',
      'ky-sos-statewide',
      'ok-sbe',
      'nd-sos',
      'fl-elections',
      'ks-sos',
      'ak-elections',
      'vt-sos',
      'vt-sos-primary-election',
      'vt-town-filings-2027',
      'wy-sos',
      'wy-sos-primary-election',
      'de-elections-general',
      'de-elections-primary',
      'de-elections-school-board',
    ]) {
      expect(adapterById(id)?.class, id).toBe(expected[id]);
    }
    // Maryland's local part and Kentucky's county clerk list are the lists of these that name county
    // and municipal candidates.
    expect(adapterById('md-sbe-local')?.coversLocalOffices).toBe(true);
    expect(adapterById('ky-sos')?.coversLocalOffices).toBe(true);
    expect(adapterById('la-parish')?.coversLocalOffices).toBe(true);
    // North Dakota's list holds the county, soil conservation district and Garrison Diversion
    // contests on the same ballot.
    expect(adapterById('nd-sos')?.coversLocalOffices).toBe(true);
    // Vermont's general list holds the town and city justices of the peace; Delaware's lists hold
    // the county offices and the school boards; Illinois SBE campaign disclosure covers municipal
    // and school board candidate committees statewide.
    expect(adapterById('vt-sos')?.coversLocalOffices).toBe(true);
    expect(adapterById('il-sbe-finance')?.coversLocalOffices).toBe(true);
    expect(adapterById('ga-fulton-qualifying')?.coversLocalOffices).toBe(true);
    expect(adapterById('wi-local-2027')?.coversLocalOffices).toBe(true);
    for (const id of [
      'de-elections-general',
      'de-elections-primary',
      'de-elections-school-board',
    ]) {
      expect(adapterById(id)?.coversLocalOffices, id).toBe(true);
    }
    // New Jersey's lists and Kentucky's Secretary of State list name state and federal offices only;
    // South Carolina's leaves out municipal elections; Oklahoma's, Florida's, Kansas's and Alaska's
    // lists leave county and municipal candidates to the county and municipal officers, as
    // Vermont's primary list and Wyoming's two lists do.
    for (const id of [
      'ak-elections',
      'fl-elections',
      'id-sos',
      'ks-sos',
      'ky-sos-statewide',
      'md-sbe-statewide',
      'mo-sos',
      'nm-sos',
      'nj-sos',
      'ok-sbe',
      'sc-ec',
      'vt-sos-primary-election',
      'wy-sos',
      'wy-sos-primary-election',
    ]) {
      expect(adapterById(id)?.coversLocalOffices, id).toBe(false);
    }
  });

  it('only the FEC sources span states', () => {
    const codes = new Set(PIPELINE_STATES.map((state) => state.code));
    for (const adapter of FILING_ADAPTERS) {
      if (adapter.id === 'fec' || adapter.id === 'fec-f2') {
        expect(adapter.state).toBe('US');
      } else {
        expect(UNIT_STATES.has(adapter.state), adapter.id).toBe(true);
        expect(codes.has(adapter.state), adapter.id).toBe(true);
      }
    }
  });
});

describe('the finance registration sources', () => {
  it('are registered adapters of their states', () => {
    expect([...FINANCE_REGISTRATION_IDS].sort()).toEqual([
      'ak-apoc-registrations',
      'al-fcpa-finance',
      'ar-sos-finance',
      'co-tracer-candidates',
      'ct-seec-finance',
      'hi-csc-finance',
      'ia-ecdb-finance',
      'id-sunshine-candidates',
      'il-sbe-finance',
      'ma-ocpf-finance',
      'me-ethics-finance',
      'mn-cfb-finance',
      'ny-boe-finance',
      'nyc-cfb-candidates',
      'pa-phila-boe-candidates',
      'ri-cf-finance',
      'tx-finance',
      'wa-finance',
    ]);
    for (const id of FINANCE_REGISTRATION_IDS) {
      expect(adapterById(id)?.state, id).toBe(id.slice(0, 2).toUpperCase());
    }
  });
});

const TABLE_FIXTURES = join(import.meta.dirname, 'table', '__fixtures__');

/** The fixture county configuration as a Washington county list with this id. */
function countyConfigText(source: string): string {
  return readFileSync(join(TABLE_FIXTURES, 'zz-fixture-county.yaml'), 'utf8')
    .replace('source: zz-fixture-county', `source: ${source}`)
    .replace('state: ZZ', 'state: WA');
}

describe('table configurations', () => {
  let dir: string | null = null;

  afterEach(async () => {
    if (dir !== null) {
      await rm(dir, { recursive: true, force: true });
      dir = null;
    }
  });

  it('a table config file registers one adapter, with its jurisdiction', async () => {
    dir = await mkdtemp(join(tmpdir(), 'filing-registry-'));
    const folder = join(dir, 'filings', 'table-adapters');
    await mkdir(folder, { recursive: true });
    await writeFile(
      join(dir, 'office-types.yaml'),
      ['county-commission', 'sheriff', 'school-board', 'county-row-other', 'city-council']
        .map((id) => `- id: ${id}`)
        .join('\n'),
    );
    await writeFile(join(folder, 'wa-fixture-county.yaml'), countyConfigText('wa-fixture-county'));
    const registry = await loadFilingRegistry(dir);
    const ids = registry.adapters.map((adapter) => adapter.id);
    expect(ids.length).toBe(FILING_ADAPTERS.length + 1);
    expect(ids).toEqual([...ids].sort());
    const table = registry.adapters.find((adapter) => adapter.id === 'wa-fixture-county');
    expect(table).toMatchObject({ state: 'WA', class: 'single_file', coversLocalOffices: true });
    expect([...registry.tableIds]).toEqual(['wa-fixture-county']);
    expect(registry.jurisdictions.get('wa-fixture-county')).toBe('census:000001');
    // The repository's own folder registers what it holds, and the coded adapters stay.
    const own = await loadFilingRegistry();
    expect(own.adapters.length).toBe(FILING_ADAPTERS.length + own.tableIds.size);
  });

  it('two configs with one id fail, as does a config named after a coded adapter', () => {
    const config = parseTableAdapterConfig(countyConfigText('wa-fixture-county'), 'fixture');
    expect(() => buildFilingRegistry([config, config])).toThrow(DuplicateAdapterError);
    const coded = parseTableAdapterConfig(countyConfigText('wa-sos'), 'fixture');
    expect(() => buildFilingRegistry([coded])).toThrow(DuplicateAdapterError);
    expect(buildFilingRegistry([config]).adapters).toHaveLength(FILING_ADAPTERS.length + 1);
  });

  it('a statewide configuration has no jurisdiction of its own', () => {
    const statewide = parseTableAdapterConfig(
      countyConfigText('wa-fixture-state').replace(
        "jurisdiction_key: 'census:000001'",
        "jurisdiction_key: 'state:WA'",
      ),
      'fixture',
    );
    expect(buildFilingRegistry([statewide]).jurisdictions.size).toBe(0);
  });
});

describe('scheduled adapter live-fetch guard', () => {
  it('never allows a scheduled non-local-only filing adapter to reject with disallowed without issuing a request', async () => {
    const sources = await loadSources();
    const localOnly = localOnlySources(FILING_ADAPTERS, sources, {});
    const emptyParse: ParseContext = {
      state: 'US',
      today: '2026-12-30',
      checkedAt: '2026-12-30T09:29:00.000Z',
      jurisdictions: [],
      districts: [],
      offices: [],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const scheduledHttpAdapters = FILING_ADAPTERS.filter(
      (adapter) =>
        !NOTICES.has(adapter.id) &&
        !localOnly.has(adapter.id) &&
        sources.some((s) => s.id === adapter.id && s.mode !== 'browser'),
    );
    expect(scheduledHttpAdapters.map((a) => a.id)).toEqual(
      expect.arrayContaining(['co-tracer-candidates', 'il-county-2027', 'in-sos', 'ne-sos']),
    );
    for (const adapter of scheduledHttpAdapters) {
      let requests = 0;
      const fetcher = {
        userAgent: 'test-agent',
        fetch(): Promise<FetchResult> {
          requests += 1;
          return Promise.resolve({ kind: 'error', status: 500, reason: 'network' });
        },
        download(): Promise<FetchResult> {
          requests += 1;
          return Promise.resolve({ kind: 'error', status: 500, reason: 'network' });
        },
        stream() {
          requests += 1;
          return Promise.resolve({ kind: 'error', status: 500, reason: 'network' } as const);
        },
      } as unknown as Fetcher;
      const ctx: AdapterContext = {
        run: {
          bucket: createMemoryBucket(),
          fetcher,
          now: new Date('2026-12-30T09:29:00.000Z'),
          today: '2026-12-30',
          runId: `guard-${adapter.id}`,
          dryRun: false,
          log: { info: () => undefined, warn: () => undefined, error: () => undefined },
        } as unknown as AdapterContext['run'],
        parse: { ...emptyParse, state: adapter.state },
        previous: null,
      };
      let error: unknown = null;
      try {
        await adapter.fetch(ctx);
      } catch (caught) {
        error = caught;
      }
      if (error instanceof FilingFetchError && error.reason === 'disallowed') {
        expect(
          requests,
          `${adapter.id} rejected disallowed without issuing a request`,
        ).toBeGreaterThan(0);
      }
    }
  });
});
