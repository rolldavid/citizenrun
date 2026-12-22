// Every state and the District of Columbia is a complete state unit in the repository: a template
// that validates, a time-zone entry, a filing adapter or a recorded reason, a rules test with
// fixtures, a forms list and run-plan templates. It also guards the registered
// adapters' personal-data tests (INV-22), the redaction of their saved pages, the absence of
// computed dates from the rules fixtures (D-380) and of forbidden sources from the templates (D-331).
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { STATE_CODES, TERRITORY_BOUNDS, US_ZONE_NAMES } from '@citizenrun/shared';
import { rulesFor } from '@citizenrun/rules';
import type { TrackKind } from '@citizenrun/rules';
import { describe, expect, it } from 'vitest';
import { FILING_ADAPTERS } from '../filings/adapters/index.ts';
import type { FilingAdapter } from '../filings/types.ts';
import { formsFileSchemaFor } from '../forms/collect.ts';
import { loadSources, loadWaveDates, sourceHosts } from '../lib/data-files.ts';
import type { SourceEntry } from '../lib/data-files.ts';
import { dataDir, repoRoot } from '../lib/paths.ts';
import { loadTimezoneRegister } from '../lib/timezones.ts';
import { parseYamlWith } from '../lib/yaml.ts';
import { FINANCE_ADAPTERS } from '../sources/finance-adapters.ts';
import { loadReferenceIds } from '../stages/shared/reference.ts';
import type { TemplateError } from './errors.ts';
import { fragmentPath, placeholderErrors } from './fragments.ts';
import {
  defaultTemplatesDir,
  isTemplateFolder,
  listTemplateFiles,
  readFragmentFiles,
  readTemplateFolder,
} from './load.ts';
import type { StateTemplate } from './schema.ts';
import { validateTemplateText } from './validate.ts';

const JURISDICTIONS_51 = [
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
  'OR',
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
] as const;

const ROOT = repoRoot();
const RULES_DIR = join(ROOT, 'packages', 'rules', 'src');
const ADAPTERS_DIR = join(ROOT, 'pipeline', 'filings', 'adapters');
const TRACKS: readonly (TrackKind | null)[] = [null, 'nonpartisan', 'party_primary', 'independent'];
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const FIXTURE_EMAIL = 'fixture@example.test';
const SCANNED_EXTENSIONS = new Set(['.csv', '.tsv', '.txt', '.html', '.json', '.xml']);
/** The start of each test case of a file, with its name. */
const CASE_START = /\bit(?:\.each\([^)]*\))?\(\s*(['"`])(.*?)\1/g;
const LONG = 120_000;

const SOURCES = await loadSources();

/**
 * The hosts a template may not cite: those of sources whose terms forbid automated collection or
 * reuse (D-331 rule 6). A host that only forbidden rows read from the owner's saved copies (mode
 * `manual` with an `owner_item`) may be cited, because a value grounded on a saved copy cites its
 * original page (D-989, D-990); the fetcher still refuses it. A host that any other forbidden row
 * names stays uncitable. A link-only source, which the fetcher also refuses, is one the app links
 * to, so it may be cited.
 */
function uncitableHosts(
  rows: readonly Pick<SourceEntry, 'forbidden' | 'mode' | 'owner_item' | 'hosts' | 'url'>[],
): readonly string[] {
  const forbidden = rows.filter((row) => row.forbidden);
  const ownerSaved = (row: (typeof forbidden)[number]): boolean =>
    row.mode === 'manual' && row.owner_item !== undefined;
  const hostsOf = (row: (typeof forbidden)[number]): readonly string[] =>
    sourceHosts(row as SourceEntry);
  const refused = new Set(forbidden.filter((row) => !ownerSaved(row)).flatMap(hostsOf));
  return [...refused];
}
const REFERENCE = await loadReferenceIds(ROOT);
const TEMPLATE_PATHS = new Map(
  (await listTemplateFiles(defaultTemplatesDir())).map((file) => [file.state, file.path]),
);

/** Every file under `dir`, recursively; an absent folder has none. */
async function walk(dir: string): Promise<string[]> {
  if (!existsSync(dir)) {
    return [];
  }
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await walk(path)));
    } else if (entry.isFile()) {
      out.push(path);
    }
  }
  return out.sort();
}

type TemplateRead =
  | { readonly ok: true; readonly template: StateTemplate; readonly texts: readonly string[] }
  | { readonly ok: false; readonly errors: readonly TemplateError[] };

/** A state's template validated as stage 3 validates it: a file, or a folder of merged fragments. */
async function readTemplate(state: string): Promise<TemplateRead> {
  const path = TEMPLATE_PATHS.get(state);
  if (path === undefined) {
    return { ok: false, errors: [{ path: 'file', message: 'the state has no template' }] };
  }
  const ctx = {
    state,
    officeTypeIds: REFERENCE.officeTypeIds,
    powerIds: REFERENCE.powerIds,
    rules: rulesFor(state),
    isFixture: false,
  };
  if (!(await isTemplateFolder(path))) {
    const text = await readFile(path, 'utf8');
    const placeholders = placeholderErrors(relative(ROOT, path), text);
    if (placeholders.length > 0) {
      return { ok: false, errors: placeholders };
    }
    const result = validateTemplateText(text, ctx);
    return result.ok ? { ok: true, template: result.template, texts: [text] } : result;
  }
  const fragments = await readFragmentFiles(path);
  const placeholders = fragments.flatMap(({ file, text }) => placeholderErrors(file, text));
  if (placeholders.length > 0) {
    return { ok: false, errors: placeholders };
  }
  const read = await readTemplateFolder(path);
  if (!read.ok) {
    return read;
  }
  const result = validateTemplateText(read.text, ctx);
  if (!result.ok) {
    return {
      ok: false,
      errors: result.errors.map((error) => ({
        path: fragmentPath(error.path, read.provenance),
        message: error.message,
      })),
    };
  }
  return { ok: true, template: result.template, texts: fragments.map((f) => f.text) };
}

const templateCache = new Map<string, Promise<TemplateRead>>();
function templateOf(state: string): Promise<TemplateRead> {
  let read = templateCache.get(state);
  if (read === undefined) {
    read = readTemplate(state);
    templateCache.set(state, read);
  }
  return read;
}

/** The names of a test file's cases whose body calls `call`; a body runs to the next case. */
function casesCalling(text: string, call: string): string[] {
  const starts = [...text.matchAll(CASE_START)];
  return starts
    .filter((match, i) => text.slice(match.index, starts[i + 1]?.index).includes(call))
    .map((match) => match[2] ?? '');
}

/** The adapter folder each registered adapter is exported from, found by identity. */
async function adapterFolders(): Promise<Map<FilingAdapter, string>> {
  const registered = new Set<FilingAdapter>(FILING_ADAPTERS);
  const out = new Map<FilingAdapter, string>();
  for (const entry of await readdir(ADAPTERS_DIR, { withFileTypes: true })) {
    const file = join(ADAPTERS_DIR, entry.name, 'adapter.ts');
    if (!entry.isDirectory() || !existsSync(file)) {
      continue;
    }
    const mod = (await import(file)) as Record<string, unknown>;
    for (const value of Object.values(mod)) {
      const candidates: unknown[] = Array.isArray(value) ? value : [value];
      for (const candidate of candidates) {
        if (registered.has(candidate as FilingAdapter)) {
          out.set(candidate as FilingAdapter, entry.name);
        }
      }
    }
  }
  return out;
}

describe('every state and the District of Columbia is a complete state unit', () => {
  it('the jurisdictions are the 50 states and the District of Columbia', () => {
    const jurisdictions = [...STATE_CODES].filter((c) => !(c in TERRITORY_BOUNDS)).sort();
    expect(jurisdictions).toEqual([...JURISDICTIONS_51]);
    expect(jurisdictions).toHaveLength(51);
  });

  it.each(JURISDICTIONS_51)(
    '%s has a template that validates',
    async (state) => {
      const read = await templateOf(state);
      const paths = read.ok ? [] : read.errors.map((error) => `${error.path}: ${error.message}`);
      expect(read.ok, `${state} template errors:\n${paths.join('\n')}`).toBe(true);
    },
    LONG,
  );

  it.each(JURISDICTIONS_51)('%s has a time-zone entry whose zones are named', async (state) => {
    const entry = (await loadTimezoneRegister()).get(state);
    expect(entry, `${state} has no time-zone entry`).toBeDefined();
    if (entry === undefined) {
      return;
    }
    const zones = [entry.default, ...entry.county_overrides.map((override) => override.zone)];
    const unnamed = zones.filter((zone) => !(zone in US_ZONE_NAMES));
    expect(unnamed).toEqual([]);
  });

  it.each(JURISDICTIONS_51)('%s has a filing adapter or a recorded reason', (state) => {
    const prefix = `${state.toLowerCase()}-`;
    const rows = SOURCES.filter((row) => row.kind === 'adapter' && row.id.startsWith(prefix));
    const registered = new Set(
      FILING_ADAPTERS.filter((adapter) => adapter.state === state).map((adapter) => adapter.id),
    );
    const served = rows.some(
      (row) =>
        (row.adapter === undefined && registered.has(row.id)) ||
        (row.adapter === 'none' && row.reason !== undefined),
    );
    const contradicted = rows
      .filter((row) => row.adapter === 'none' && registered.has(row.id))
      .map((row) => row.id);
    expect(served, `${state} has no registered adapter row and no adapter: none row`).toBe(true);
    expect(contradicted, 'registered and marked adapter: none').toEqual([]);
  });

  it.each(JURISDICTIONS_51)('%s has a state test file and fixtures', async (state) => {
    const st = state.toLowerCase();
    expect(existsSync(join(RULES_DIR, 'states', `${st}.test.ts`)), `${st}.test.ts`).toBe(true);
    const fixtures = (await walk(join(RULES_DIR, '__fixtures__', st))).filter((path) =>
      path.endsWith('.fixtures.ts'),
    );
    expect(fixtures.length, `${state} has no fixture file`).toBeGreaterThan(0);
  });

  it.each(JURISDICTIONS_51)('%s has a forms list', async (state) => {
    const label = `data/forms/${state.toLowerCase()}.yaml`;
    const path = join(dataDir(), 'forms', `${state.toLowerCase()}.yaml`);
    expect(existsSync(path), `${label} exists`).toBe(true);
    const text = await readFile(path, 'utf8');
    expect(() =>
      parseYamlWith(text, label, formsFileSchemaFor(state, REFERENCE.officeTypeIds)),
    ).not.toThrow();
  });

  it.each(JURISDICTIONS_51)(
    '%s has run-plan templates',
    async (state) => {
      const read = await templateOf(state);
      expect(read.ok, `${state} template does not validate`).toBe(true);
      const rules = rulesFor(state);
      expect(rules).not.toBeNull();
      if (!read.ok || rules === null) {
        return;
      }
      const ids = new Set<string>([
        ...read.template.statewide.map((entry) => entry.office_type),
        ...read.template.legislature.map((chamber) => chamber.office_type),
        ...read.template.government_types.flatMap((type) =>
          type.offices.map((entry) => entry.office_type),
        ),
      ]);
      const planned = [...ids].filter((id) =>
        TRACKS.some((track) => rules.runPlan(id, track, '2027-12-01') !== null),
      );
      expect(planned.length, `${state} has no office type with a run plan`).toBeGreaterThan(0);
    },
    LONG,
  );

  it(
    "every registered adapter's test proves the personal-data rule",
    async () => {
      const folders = await adapterFolders();
      const problems: string[] = [];
      for (const adapter of FILING_ADAPTERS) {
        const folder = folders.get(adapter);
        if (folder === undefined) {
          problems.push(`${adapter.id}: exported from no adapter folder`);
          continue;
        }
        const tests = (await readdir(join(ADAPTERS_DIR, folder))).filter((name) =>
          name.endsWith('.test.ts'),
        );
        let proved = false;
        for (const name of tests) {
          const text = await readFile(join(ADAPTERS_DIR, folder, name), 'utf8');
          if (casesCalling(text, 'expectNoPersonalData(').length > 0) {
            proved = true;
          }
        }
        if (!proved) {
          problems.push(`${adapter.id}: no case in ${folder}/ calls expectNoPersonalData`);
        }
      }
      expect(problems).toEqual([]);
    },
    LONG,
  );

  it('every adapter fixture is redacted and has its sidecar', async () => {
    const problems: string[] = [];
    for (const entry of await readdir(ADAPTERS_DIR, { withFileTypes: true })) {
      if (!entry.isDirectory()) {
        continue;
      }
      const files = await walk(join(ADAPTERS_DIR, entry.name, '__fixtures__'));
      for (const path of files) {
        const name = path.slice(path.lastIndexOf('/') + 1);
        // A `zz-` file is made up for the test (state ZZ), not a saved page.
        if (name.endsWith('.meta.json') || name.endsWith('.ts') || name.startsWith('zz-')) {
          continue;
        }
        const shown = relative(ROOT, path);
        if (!existsSync(`${path}.meta.json`)) {
          problems.push(`${shown}: no sidecar`);
        }
        const dot = name.lastIndexOf('.');
        if (dot >= 0 && SCANNED_EXTENSIONS.has(name.slice(dot).toLowerCase())) {
          const text = await readFile(path, 'utf8');
          const other = (text.match(EMAIL) ?? []).filter((match) => match !== FIXTURE_EMAIL);
          if (other.length > 0) {
            problems.push(`${shown}: ${String(other.length)} email addresses not redacted`);
          }
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('no fixture holds a computed date', async () => {
    const problems: string[] = [];
    for (const row of await loadWaveDates()) {
      if (row.basis !== 'computed_from_statute') {
        continue;
      }
      const dir = join(RULES_DIR, '__fixtures__', row.state.toLowerCase());
      for (const path of await walk(dir)) {
        if ((await readFile(path, 'utf8')).includes(row.first_2028_window_opens)) {
          problems.push(`${relative(ROOT, path)} holds ${row.first_2028_window_opens}`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it(
    'no template cites a forbidden source',
    async () => {
      const forbidden = uncitableHosts(SOURCES);
      expect(forbidden.length).toBeGreaterThan(0);
      const problems: string[] = [];
      for (const state of JURISDICTIONS_51) {
        const read = await templateOf(state);
        expect(read.ok, `${state} template does not validate`).toBe(true);
        if (!read.ok) {
          continue;
        }
        for (const text of read.texts) {
          for (const url of text.match(/https:\/\/[^\s'"<>`]+/g) ?? []) {
            let host: string;
            try {
              host = new URL(url).hostname;
            } catch {
              continue;
            }
            if (forbidden.some((h) => host === h || host.endsWith(`.${h}`))) {
              problems.push(`${state}: ${host}`);
            }
          }
        }
      }
      expect(problems).toEqual([]);
    },
    LONG,
  );

  it('a forbidden host is citable only when every forbidden row naming it reads owner saves', () => {
    const row = (url: string, extra: Partial<SourceEntry>) =>
      ({ url, forbidden: true, mode: 'http', ...extra }) as SourceEntry;
    const rows = [
      // Read only from the owner's saved copies: citable.
      row('https://saved.example.gov/a', { mode: 'manual', owner_item: 'saved-pages' }),
      // Manual with no owner item: never read, so not citable.
      row('https://manual.example.gov/a', { mode: 'manual' }),
      // Terms refused, not saved: not citable.
      row('https://refused.example.gov/a', {}),
      // A host one owner-saved row and one refused row share: not citable.
      row('https://shared.example.gov/a', { mode: 'manual', owner_item: 'shared-pages' }),
      row('https://shared.example.gov/b', {}),
      // A link-only or allowed row is no forbidden row.
      { ...row('https://linked.example.gov/a', {}), forbidden: false, link_only: true },
    ];
    expect([...uncitableHosts(rows)].sort()).toEqual([
      'manual.example.gov',
      'refused.example.gov',
      'shared.example.gov',
    ]);
  });

  it('every finance adapter belongs to one of the 51 and has a terms entry', () => {
    const known = new Set<string>(JURISDICTIONS_51);
    const ids = new Set(SOURCES.map((row) => row.id));
    expect(FINANCE_ADAPTERS.length).toBeGreaterThan(0);
    const problems = FINANCE_ADAPTERS.flatMap(({ adapter }) => [
      ...(known.has(adapter.state) ? [] : [`${adapter.id}: state ${adapter.state}`]),
      ...(ids.has(adapter.id) ? [] : [`${adapter.id}: no data/sources.yaml row`]),
    ]);
    expect(problems).toEqual([]);
  });
});
