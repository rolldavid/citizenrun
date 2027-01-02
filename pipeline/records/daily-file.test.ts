import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadRecordsFiles } from '../lib/data-files-records.ts';
import type { RecordsBodyEntry } from '../lib/data-files-records.ts';
import { repoRoot } from '../lib/paths.ts';
import { DataFileError, parseYaml } from '../lib/yaml.ts';
import { stateJurisdictionId } from './openstates-jurisdictions.ts';
import {
  CHAMBERS_REGISTERED_LATER,
  DAILY_DIR,
  DAILY_PARSERS_DIR,
  DAILY_PARSER_IDS,
  DailyRecordsFileSchema,
  loadDailyFiles,
} from './daily-file.ts';
import type { DailyParserId } from './daily-file.ts';

const STATES = [
  ...['AK', 'AL', 'AR', 'AZ', 'CA', 'CO', 'CT', 'DC', 'DE', 'FL', 'GA', 'HI'],
  ...['IA', 'ID', 'IL', 'IN', 'KS', 'KY', 'LA', 'MA', 'MD', 'ME', 'MI', 'MN'],
  ...['MO', 'MS', 'MT', 'NC', 'ND', 'NE', 'NH', 'NJ', 'NM', 'NV', 'NY', 'OH'],
  ...['OK', 'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VA', 'VT', 'WA'],
  ...['WI', 'WV', 'WY'],
];
const PILOTS = ['NC', 'WA', 'TX', 'LA', 'VA'];

/** The repository files are read with the parser ids of A4 as the modules; the disk check is tested on its own below. */
const knownParser = (id: DailyParserId): boolean => DAILY_PARSER_IDS.includes(id);

const VALID = {
  state: 'NC',
  openstates: {
    jurisdiction: 'ocd-jurisdiction/country:us/state:nc/government',
    sessions: [{ id: '2025', name: '2025-2026 Session', start: '2025-01-11', end: '2026-07-01' }],
  },
  own_source: {
    host: 'www.ncleg.gov',
    listing_url: 'https://www.ncleg.gov/Legislation/Votes',
    format: 'html',
    parser: 'nc-votes',
    reason: null,
  },
  chambers: ['nc-house', 'nc-senate'],
};

function withSource(patch: Record<string, unknown>): unknown {
  return { ...VALID, own_source: { ...VALID.own_source, ...patch } };
}

const YAML_OF_VALID = `state: NC
openstates:
  jurisdiction: 'ocd-jurisdiction/country:us/state:nc/government'
  sessions:
    - { id: '2025', name: '2025-2026 Session', start: 2025-01-11, end: 2026-07-01 }
own_source:
  host: www.ncleg.gov
  listing_url: 'https://www.ncleg.gov/Legislation/Votes'
  format: html
  parser: nc-votes
  reason: null
chambers: [nc-house, nc-senate]
`;

const PILOT_BODIES: readonly RecordsBodyEntry[] = (() => {
  const bodies = loadRecordsFiles(repoRoot()).bodies;
  if (bodies === null) throw new Error('data/records/bodies.yaml is missing');
  return bodies;
})();

let temp: string | null = null;

/** A repository root holding one daily file and, when named, the parser module files. */
function tempRoot(files: Record<string, string>, parsers: readonly string[] = []): string {
  temp = mkdtempSync(join(tmpdir(), 'daily-file-'));
  const folder = join(temp, 'data', DAILY_DIR);
  mkdirSync(folder, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
  mkdirSync(join(temp, DAILY_PARSERS_DIR), { recursive: true });
  for (const id of parsers) writeFileSync(join(temp, DAILY_PARSERS_DIR, `${id}.ts`), '');
  return temp;
}

function problemsOf(run: () => unknown): readonly string[] {
  try {
    run();
  } catch (error) {
    if (error instanceof DataFileError) return error.problems;
    throw error;
  }
  return [];
}

afterEach(() => {
  if (temp !== null) rmSync(temp, { recursive: true, force: true });
  temp = null;
});

describe('data/records/daily/', () => {
  const files = loadDailyFiles(repoRoot(), { parserModuleExists: knownParser });

  it('every daily file parses', () => {
    expect([...files.keys()].sort()).toEqual(STATES);
  });

  it('wired states name their parsers; the others name a reason', () => {
    const expectedParser: Readonly<Record<string, DailyParserId>> = {
      AK: 'ak-journals',
      AR: 'ar-votes',
      CA: 'ca-pubinfo',
      CO: 'co-votes',
      DC: 'dc-council',
      DE: 'de-votes',
      FL: 'fl-votes',
      IA: 'ia-votes',
      ID: 'id-votes',
      KS: 'ks-votes',
      KY: 'ky-votes',
      LA: 'la-votes',
      MA: 'ma-journals',
      MD: 'md-votes',
      ME: 'me-rollcalls',
      MI: 'mi-journals',
      MN: 'mn-votes',
      MO: 'mo-journal',
      MS: 'ms-votes',
      MT: 'mt-api',
      NC: 'nc-votes',
      ND: 'nd-rollcalls',
      NE: 'ne-votes',
      NH: 'nh-rollcalls',
      NJ: 'nj-votes',
      NM: 'nm-votes',
      NV: 'nv-votes',
      NY: 'ny-openleg',
      OH: 'oh-lis',
      OR: 'or-odata',
      PA: 'pa-rollcalls',
      RI: 'ri-votes',
      SC: 'sc-votes',
      SD: 'sd-api',
      TN: 'tn-votes',
      TX: 'tx-journal',
      UT: 'ut-journals',
      VA: 'va-lis',
      VT: 'vt-json',
      WA: 'wa-lws',
      WI: 'wi-votes',
      WV: 'wv-votes',
      WY: 'wy-odata',
    };
    for (const [state, file] of files) {
      const expected = expectedParser[state] ?? null;
      expect([state, file.own_source.parser]).toEqual([state, expected]);
      expect([state, file.own_source.reason === null]).toEqual([state, expected !== null]);
    }
  });

  it('every named parser module exists on disk under parsers/ or parsers/native/', () => {
    const onDisk = loadDailyFiles(repoRoot());
    expect([...onDisk.keys()].sort()).toEqual(STATES);
  });

  it("each file's chambers exist in bodies.yaml or are registered later", () => {
    const keys = new Set(PILOT_BODIES.map((entry) => entry.key));
    for (const [state, file] of files) {
      for (const chamber of file.chambers) {
        const known = PILOTS.includes(state)
          ? keys.has(chamber)
          : keys.has(chamber) || CHAMBERS_REGISTERED_LATER.includes(chamber);
        expect([state, chamber, known]).toEqual([state, chamber, true]);
      }
    }
  });

  it('every session lies in 2025 to 2027 and each file names its state', () => {
    for (const [state, file] of files) {
      expect(file.openstates.jurisdiction).toBe(stateJurisdictionId(state));
      for (const session of file.openstates.sessions) {
        const end = session.end ?? '9999-12-31';
        expect([state, session.id, end >= '2025-01-01' && session.start <= '2027-12-31']).toEqual([
          state,
          session.id,
          true,
        ]);
      }
    }
  });

  it('a session id is a quoted string in every file, never a number', () => {
    for (const state of STATES) {
      const path = join(repoRoot(), 'data', DAILY_DIR, `${state.toLowerCase()}.yaml`);
      const raw = parseYaml(readFileSync(path, 'utf8'), path) as {
        openstates: { sessions: { id: unknown }[] };
      };
      for (const session of raw.openstates.sessions) expect(typeof session.id).toBe('string');
    }
  });
});

describe('DailyRecordsFileSchema', () => {
  it('accepts a valid file', () => {
    expect(DailyRecordsFileSchema.safeParse(VALID).success).toBe(true);
  });

  it('accepts DC with its district ocd-jurisdiction and rejects state:dc (DL-S21-C7)', () => {
    const dcValid = {
      state: 'DC',
      openstates: {
        jurisdiction: 'ocd-jurisdiction/country:us/district:dc/government',
        sessions: [{ id: '26', name: 'Council Period 26', start: '2025-01-02', end: '2026-12-31' }],
      },
      own_source: {
        host: 'lims.dccouncil.gov',
        listing_url: 'https://lims.dccouncil.gov/',
        format: 'json',
        parser: null,
        reason: 'Open States API covers DC Council daily.',
      },
      chambers: ['dc-legislature'],
    };
    expect(DailyRecordsFileSchema.safeParse(dcValid).success).toBe(true);
    expect(
      DailyRecordsFileSchema.safeParse({
        ...dcValid,
        openstates: {
          ...dcValid.openstates,
          jurisdiction: 'ocd-jurisdiction/country:us/state:dc/government',
        },
      }).success,
    ).toBe(false);
  });

  it('an http listing fails', () => {
    const result = DailyRecordsFileSchema.safeParse(
      withSource({ listing_url: 'http://www.ncleg.gov/Legislation/Votes' }),
    );
    expect(result.success).toBe(false);
  });

  it('a parser id that is not a parser fails', () => {
    expect(DailyRecordsFileSchema.safeParse(withSource({ parser: 'nc-journal' })).success).toBe(
      false,
    );
  });

  it('no parser and no reason fails; a parser with a reason fails', () => {
    expect(DailyRecordsFileSchema.safeParse(withSource({ parser: null })).success).toBe(false);
    expect(DailyRecordsFileSchema.safeParse(withSource({ reason: 'needs a search' })).success).toBe(
      false,
    );
    expect(
      DailyRecordsFileSchema.safeParse(withSource({ parser: null, reason: 'needs a search' }))
        .success,
    ).toBe(true);
  });

  it("a host that is not the listing's fails", () => {
    expect(DailyRecordsFileSchema.safeParse(withSource({ host: 'ncleg.gov' })).success).toBe(false);
  });

  it("an unknown key, a wrong jurisdiction, another state's chamber and a reversed session fail", () => {
    expect(DailyRecordsFileSchema.safeParse({ ...VALID, extra: 1 }).success).toBe(false);
    expect(
      DailyRecordsFileSchema.safeParse({
        ...VALID,
        openstates: {
          ...VALID.openstates,
          jurisdiction: 'ocd-jurisdiction/country:us/state:sc/government',
        },
      }).success,
    ).toBe(false);
    expect(DailyRecordsFileSchema.safeParse({ ...VALID, chambers: ['sc-house'] }).success).toBe(
      false,
    );
    expect(
      DailyRecordsFileSchema.safeParse({
        ...VALID,
        openstates: {
          ...VALID.openstates,
          sessions: [{ id: '2025', name: 'x', start: '2026-07-01', end: '2025-01-11' }],
        },
      }).success,
    ).toBe(false);
  });
});

describe('loadDailyFiles', () => {
  it('a parser id without a module fails', () => {
    const root = tempRoot({ 'nc.yaml': YAML_OF_VALID });
    const problems = problemsOf(() => loadDailyFiles(root, { bodies: PILOT_BODIES }));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/own_source\.parser: the parser has no module$/);
  });

  it("a parser whose module is on disk passes, by default from the root's parsers folder", () => {
    const root = tempRoot({ 'nc.yaml': YAML_OF_VALID }, ['nc-votes']);
    const files = loadDailyFiles(root, { bodies: PILOT_BODIES });
    expect(files.get('NC')?.own_source.parser).toBe('nc-votes');
  });

  it('an http listing in a file fails with its path and line, never its value', () => {
    const text = YAML_OF_VALID.replace('https://www.ncleg', 'http://www.ncleg');
    const root = tempRoot({ 'nc.yaml': text }, ['nc-votes']);
    const problems = problemsOf(() => loadDailyFiles(root, { bodies: PILOT_BODIES }));
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join('\n')).toContain('own_source.listing_url (line 8)');
    expect(problems.join('\n')).not.toContain('http://');
  });

  it('a chamber neither in bodies.yaml nor registered later fails', () => {
    const root = tempRoot({ 'nc.yaml': YAML_OF_VALID }, ['nc-votes']);
    const bodies = PILOT_BODIES.filter((entry) => entry.key !== 'nc-senate');
    const problems = problemsOf(() => loadDailyFiles(root, { bodies }));
    expect(problems).toEqual([
      expect.stringMatching(/chambers\[1\]: not a key of data\/records\/bodies\.yaml/),
    ]);
  });

  it('a chamber registered later passes before bodies.yaml has it', () => {
    const text = YAML_OF_VALID.replaceAll('nc', 'ut')
      .replaceAll('NC', 'UT')
      .replace('parser: ut-votes', 'parser: null')
      .replace('reason: null', "reason: 'pdf journals'");
    const root = tempRoot({ 'ut.yaml': text });
    const files = loadDailyFiles(root, { bodies: PILOT_BODIES });
    expect(files.get('UT')?.chambers).toEqual(['ut-house', 'ut-senate']);
  });

  it('a file not named after its state fails', () => {
    const root = tempRoot({ 'wa.yaml': YAML_OF_VALID }, ['nc-votes']);
    const problems = problemsOf(() => loadDailyFiles(root, { bodies: PILOT_BODIES }));
    expect(problems).toEqual([
      expect.stringMatching(/state: the file is not named after its state$/),
    ]);
  });

  it('an absent folder is an empty map', () => {
    temp = mkdtempSync(join(tmpdir(), 'daily-file-'));
    expect(loadDailyFiles(temp, { bodies: null }).size).toBe(0);
  });
});
