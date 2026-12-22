import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { issue, ISSUE_IDS, VOTES_MODEL_CODES } from '@citizenrun/shared';
import { stackBuckets } from './e2e-stack.ts';
import { repoRoot } from './lib/repo-root.ts';

const ROOT = repoRoot();
const SKIPPED_FOLDERS = new Set(['node_modules', 'dist', '.expo', 'ios', 'android']);
const SKIPPED_PATHS = new Set(['packages/shared/src/api']);
const CARDS_SRC = 'packages/cards/src';
const PRIMITIVES = '@citizenrun/cards/primitives';

/** Every `.ts` and `.tsx` file under `apps/` and `packages/`, relative to the root. */
function sourceFiles(): string[] {
  const found: string[] = [];
  const visit = (dir: string): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      const rel = relative(ROOT, path);
      if (entry.isDirectory()) {
        if (!SKIPPED_FOLDERS.has(entry.name) && !SKIPPED_PATHS.has(rel)) {
          visit(path);
        }
      } else if (/\.tsx?$/.test(entry.name)) {
        found.push(rel);
      }
    }
  };
  visit(join(ROOT, 'apps'));
  visit(join(ROOT, 'packages'));
  return found.sort();
}

describe('source rules', () => {
  it('scans the source files of the packages', () => {
    expect(sourceFiles()).toContain('packages/shared/src/index.ts');
  });

  it('no compact notation through Intl', () => {
    const pattern = /notation\s*:\s*['"]compact['"]/;
    const offenders = sourceFiles().filter((file) =>
      pattern.test(readFileSync(join(ROOT, file), 'utf8')),
    );
    expect(offenders).toEqual([]);
  });
});

/** The one file that divides a time difference by the length of a day. */
const DAY_COUNT_FILE = 'packages/shared/src/time/days-until.ts';
/** Generated files, which no rule here reads. */
const GENERATED_PATHS = ['packages/shared/src/brand.ts', 'packages/cards/src/generated/'];
/** A time difference divided by the length of a day. */
const DIVIDED_BY_A_DAY =
  /\/\s*\(?\s*(?:86_?400_?000|864e5|1000\s*\*\s*60\s*\*\s*60\s*\*\s*24|24\s*\*\s*60\s*\*\s*60\s*\*\s*1000|86_?400\s*\*\s*1000|1000\s*\*\s*86_?400)\b/;
/** A day-count helper of a date library. */
const DAY_DIFFERENCE_HELPER = /\b(?:differenceInCalendarDays|differenceInDays)\b/;

/** The line numbers (from 1) of `source` that count days other than through daysUntil. */
function findDayCounts(source: string): number[] {
  return source
    .split('\n')
    .flatMap((line, index) =>
      DIVIDED_BY_A_DAY.test(line) || DAY_DIFFERENCE_HELPER.test(line) ? [index + 1] : [],
    );
}

describe('the only subtraction', () => {
  it('finds a difference divided by a day and leaves a later instant alone', () => {
    expect(findDayCounts('const d = (b - a) / 86_400_000;')).toEqual([1]);
    expect(findDayCounts('const later = now + 30 * 86_400_000;')).toEqual([]);
    expect(findDayCounts('const d = (b - a) / (24 * 60 * 60 * 1000);')).toEqual([1]);
    expect(findDayCounts('const x = 1;\nconst d = differenceInCalendarDays(b, a);')).toEqual([2]);
  });

  it('the only subtraction', () => {
    const files = sourceFiles().filter(
      (file) => file !== DAY_COUNT_FILE && !GENERATED_PATHS.some((path) => file.startsWith(path)),
    );
    expect(files).toContain('packages/shared/src/time/filing-window.ts');
    const offenders = files.flatMap((file) =>
      findDayCounts(readFileSync(join(ROOT, file), 'utf8')).map(
        (line) => `${file}:${String(line)}`,
      ),
    );
    expect(offenders).toEqual([]);
  });
});

/** Every `.ts` and `.tsx` file under `dir` (relative to the root), or none when the folder does not exist. */
function filesUnder(dir: string): string[] {
  const found: string[] = [];
  const visit = (path: string): void => {
    let entries;
    try {
      entries = readdirSync(path, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const child = join(path, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED_FOLDERS.has(entry.name)) {
          visit(child);
        }
      } else if (/\.tsx?$/.test(entry.name)) {
        found.push(relative(ROOT, child));
      }
    }
  };
  visit(join(ROOT, dir));
  return found.sort();
}

/** The primitives no canvas uses: only the spike card draws the four spike elements, and nothing draws TSpan or Mask. */
const SPIKE_ONLY_PRIMITIVES: ReadonlySet<string> = new Set([
  'TSpan',
  'Defs',
  'LinearGradient',
  'Stop',
  'ClipPath',
  'Mask',
]);

/**
 * The spike-only names `source` imports from the primitives entry: named imports, with or without `type`,
 * across lines and after a default import. A namespace import reaches every primitive, so it is reported
 * as `* as <name>`.
 */
function forbiddenPrimitiveImports(source: string): string[] {
  const statement = /\bimport\s+(?:type\s+)?([^'";]*?)\s*\bfrom\s*['"]([^'"]+)['"]/g;
  const names: string[] = [];
  for (const match of source.matchAll(statement)) {
    if (match[2] !== PRIMITIVES) {
      continue;
    }
    const clause = match[1] ?? '';
    const namespace = /\*\s*as\s+([\w$]+)/.exec(clause);
    if (namespace?.[1] !== undefined) {
      names.push(`* as ${namespace[1]}`);
    }
    const named = /\{([^}]*)\}/.exec(clause)?.[1] ?? '';
    for (const specifier of named.split(',')) {
      const imported = specifier
        .trim()
        .replace(/^type\s+/, '')
        .split(/\s+as\s+/)[0]
        ?.trim();
      if (imported !== undefined && SPIKE_ONLY_PRIMITIVES.has(imported)) {
        names.push(imported);
      }
    }
  }
  return names;
}

/** The canvas files the plain-canvas rule covers. The spike card and its own test are the one exception (D-100). */
function plainCanvasFiles(): string[] {
  const spikeCard = new Set([
    `${CARDS_SRC}/templates/hello-card.tsx`,
    `${CARDS_SRC}/templates/hello-card.test.tsx`,
  ]);
  return ['templates', 'regions', 'model', 'art', 'generated']
    .flatMap((folder) => filesUnder(`${CARDS_SRC}/${folder}`))
    .filter((file) => !spikeCard.has(file));
}

/** The line numbers (from 1) of `source` that turn font scaling off. */
function findDisabledFontScaling(source: string): number[] {
  const pattern = /allowFontScaling\s*(=\s*\{\s*false\s*\}|:\s*false)/;
  return source.split('\n').flatMap((line, index) => (pattern.test(line) ? [index + 1] : []));
}

describe('plain canvas imports', () => {
  it('finds a spike-only primitive among named imports', () => {
    const source = `import { Rect, ClipPath } from '${PRIMITIVES}';`;
    expect(forbiddenPrimitiveImports(source)).toEqual(['ClipPath']);
  });

  it('finds spike-only primitives in a type import spread across lines', () => {
    const source = [
      'import type {',
      '  RectProps,',
      '  TSpan as Line,',
      '  Mask,',
      `} from "${PRIMITIVES}";`,
      `import { type Defs, G } from '${PRIMITIVES}';`,
    ].join('\n');
    expect(forbiddenPrimitiveImports(source)).toEqual(['TSpan', 'Mask', 'Defs']);
  });

  it('finds a spike-only primitive after a default import', () => {
    const source = `import Primitives, { Rect, type ClipPath } from '${PRIMITIVES}';`;
    expect(forbiddenPrimitiveImports(source)).toEqual(['ClipPath']);
  });

  it('refuses a namespace import, which reaches every primitive', () => {
    expect(forbiddenPrimitiveImports(`import * as P from '${PRIMITIVES}';`)).toEqual(['* as P']);
    expect(forbiddenPrimitiveImports(`import Primitives, * as Q from '${PRIMITIVES}';`)).toEqual([
      '* as Q',
    ]);
  });

  it('accepts the plain primitives', () => {
    expect(forbiddenPrimitiveImports(`import { Rect } from '${PRIMITIVES}';`)).toEqual([]);
  });

  it('ignores the same names imported from another module', () => {
    expect(forbiddenPrimitiveImports("import { ClipPath } from 'react-native-svg';")).toEqual([]);
  });

  it('scans the card folders that exist', () => {
    expect(plainCanvasFiles()).toContain(`${CARDS_SRC}/art/empty-chair.tsx`);
    expect(plainCanvasFiles()).not.toContain(`${CARDS_SRC}/templates/hello-card.tsx`);
  });

  it('no canvas file imports a spike-only primitive', () => {
    const offenders = plainCanvasFiles().flatMap((file) =>
      forbiddenPrimitiveImports(readFileSync(join(ROOT, file), 'utf8')).map(
        (name) => `${file} imports ${name}`,
      ),
    );
    expect(offenders).toEqual([]);
  });

  it('no canvas file but the spike card passes the clipPath prop', () => {
    const prop = /\bclipPath\s*[=:]/;
    const offenders = plainCanvasFiles().filter((file) =>
      prop.test(readFileSync(join(ROOT, file), 'utf8')),
    );
    expect(offenders).toEqual([]);
  });
});

describe('no text turns font scaling off', () => {
  it('finds allowFontScaling={false} on a Text element', () => {
    const source = ['const a = 1;', '<Text allowFontScaling={false}>Wren County</Text>'].join('\n');
    expect(findDisabledFontScaling(source)).toEqual([2]);
  });

  it('finds allowFontScaling: false in an object', () => {
    expect(findDisabledFontScaling('const props = { allowFontScaling: false };')).toEqual([1]);
  });

  it('accepts allowFontScaling={true}', () => {
    expect(findDisabledFontScaling('<Text allowFontScaling={true}>Alder</Text>')).toEqual([]);
  });

  it('no file of the app source turns font scaling off', () => {
    const files = filesUnder('apps/mobile/src');
    expect(files.length).toBeGreaterThan(0);
    const offenders = files.flatMap((file) =>
      findDisabledFontScaling(readFileSync(join(ROOT, file), 'utf8')).map(
        (line) => `${file}:${String(line)}`,
      ),
    );
    expect(offenders).toEqual([]);
  });
});

/** One row of the issue data file, in the shape the pipeline loads. */
type IssueRow = {
  id: string;
  name: string;
  sort: number;
  icon: string;
  colorLight: string;
  colorDark: string;
};

const ISSUE_ROW =
  /^- \{ id: ([a-z0-9-]+),\s+name: (.+),\s+sort: (\d+),\s+icon: ([a-z0-9-]+),\s+color_light: "(#[0-9A-F]{6})",\s+color_dark: "(#[0-9A-F]{6})" \}$/;

/**
 * Reads the issue data file line by line. A line that is not blank, not a comment and not a row in the
 * expected shape throws with its line number, so a change of format fails loudly.
 */
function readIssueRows(text: string): IssueRow[] {
  const rows: IssueRow[] = [];
  text.split('\n').forEach((line, index) => {
    if (line.trim() === '' || line.startsWith('#')) return;
    const match = ISSUE_ROW.exec(line);
    if (match === null) {
      throw new Error(`data/issues.yaml line ${String(index + 1)} is not an issue row: ${line}`);
    }
    const [, id = '', name = '', sort = '', icon = '', colorLight = '', colorDark = ''] = match;
    rows.push({ id, name, sort: Number(sort), icon, colorLight, colorDark });
  });
  return rows;
}

describe('issue art and data', () => {
  const rows = (): IssueRow[] =>
    readIssueRows(readFileSync(join(ROOT, 'data', 'issues.yaml'), 'utf8'));
  const sorted = (ids: readonly string[]): string[] => [...ids].sort();

  it('reads a row and refuses a line in another shape', () => {
    const row =
      '- { id: fixture-issue, name: "Fixture, issue", sort: 1,  icon: fixture-issue, color_light: "#0A0B0C", color_dark: "#1A1B1C" }';
    expect(readIssueRows(`# comment\n\n${row}\n`)).toEqual([
      {
        id: 'fixture-issue',
        name: '"Fixture, issue"',
        sort: 1,
        icon: 'fixture-issue',
        colorLight: '#0A0B0C',
        colorDark: '#1A1B1C',
      },
    ]);
    expect(() => readIssueRows(`${row}\n- id: fixture-issue\n`)).toThrow('line 2');
    expect(() => readIssueRows(row.replace('#0A0B0C', '#0a0b0c'))).toThrow('line 1');
  });

  it('issue icon files are the issue ids', () => {
    const files = readdirSync(join(ROOT, 'packages', 'cards', 'art', 'issues'))
      .filter((file) => file.endsWith('.svg'))
      .map((file) => file.slice(0, -'.svg'.length));
    const data = rows();
    expect(data).toHaveLength(19);
    expect(sorted(files)).toEqual(sorted(data.map((row) => row.id)));
    expect(sorted(files)).toEqual(sorted(ISSUE_IDS));
    for (const row of data) {
      expect(row.icon, row.id).toBe(row.id);
    }
  });

  it('issue ids match the data file', () => {
    const data = [...rows()].sort((a, b) => a.sort - b.sort);
    expect(data.map((row) => row.id)).toEqual([...ISSUE_IDS]);
    for (const row of data) {
      const tokens: Readonly<Partial<Record<string, { light: string; dark: string }>>> = issue;
      expect(row.colorLight, `${row.id} light`).toBe(tokens[row.id]?.light);
      expect(row.colorDark, `${row.id} dark`).toBe(tokens[row.id]?.dark);
    }
  });
});

describe('the pipeline home', () => {
  const lines = (path: string): string[] => readFileSync(join(ROOT, path), 'utf8').split('\n');

  it("the development worker never reads the pipeline's home", () => {
    expect(lines('apps/worker/.env.example')).toContain('DATA_BUCKET=dev-data');
    expect(lines('pipeline/.env.example')).toContain('DATA_BUCKET=data');
    const init = readFileSync(join(ROOT, 'docker/seaweedfs/init.sh'), 'utf8');
    const created = /for bucket in ([a-z -]+); do/.exec(init)?.[1]?.split(' ') ?? [];
    expect(created).toContain('data');
    expect(created).toContain('dev-data');
    expect(stackBuckets('seeded').data).toBe('e2e-data');
    expect(stackBuckets('standIn').data).toBe('data');
  });
});

const OFFICE_TYPE_START = /^- id: ([a-z0-9]+(-[a-z0-9]+)*)$/;
const OFFICE_TYPE_ILLUSTRATION = /^ {2}illustration: ([a-z0-9]+(-[a-z0-9]+)*)$/;

/**
 * The distinct illustration ids of the office types file, in first-seen order. The same strict line
 * format as the cards generator's reader: a record starts at `- id: <id>` and holds exactly one
 * `  illustration: <id>` line; anything else in those two shapes throws with its line number.
 */
function readIllustrationIds(yamlText: string): string[] {
  const ids: string[] = [];
  let record: { id: string; line: number; illustration: string | null } | null = null;
  const close = (): void => {
    if (record !== null && record.illustration === null) {
      throw new Error(
        `data/office-types.yaml line ${String(record.line)}: ${record.id} has no illustration`,
      );
    }
  };
  const seen = new Set<string>();
  yamlText.split('\n').forEach((text, index) => {
    const line = index + 1;
    const start = OFFICE_TYPE_START.exec(text);
    if (start !== null) {
      close();
      const id = start[1] ?? '';
      if (seen.has(id))
        throw new Error(`data/office-types.yaml line ${String(line)}: ${id} repeats`);
      seen.add(id);
      record = { id, line, illustration: null };
      return;
    }
    if (text.startsWith('-')) {
      throw new Error(`data/office-types.yaml line ${String(line)} does not start a record`);
    }
    if (!/^\s*illustration\s*:/.test(text)) return;
    const match = OFFICE_TYPE_ILLUSTRATION.exec(text);
    if (match === null || record === null || record.illustration !== null) {
      throw new Error(`data/office-types.yaml line ${String(line)} is not one illustration line`);
    }
    record.illustration = match[1] ?? '';
    if (!ids.includes(record.illustration)) ids.push(record.illustration);
  });
  close();
  if (seen.size === 0) throw new Error('data/office-types.yaml holds no office type');
  return ids;
}

/** One message per office or pin file that is missing for an illustration id or is no id. */
function officeArtParityProblems(input: {
  illustrationIds: readonly string[];
  officeFiles: readonly string[];
  pinFiles: readonly string[];
}): string[] {
  const problems: string[] = [];
  const ids = new Set(input.illustrationIds);
  const groups = [
    { folder: 'art/offices', files: input.officeFiles },
    { folder: 'art/pins', files: input.pinFiles },
  ];
  for (const { folder, files } of groups) {
    const names = new Set(files.map((file) => file.replace(/\.svg$/, '')));
    for (const id of input.illustrationIds) {
      if (!names.has(id)) problems.push(`${folder} has no file for the illustration ${id}`);
    }
    for (const file of files) {
      if (!ids.has(file.replace(/\.svg$/, ''))) {
        problems.push(`${folder}/${file} is not named by an illustration id`);
      }
    }
  }
  return problems;
}

const OFFICE_ART_FOLDER = 'packages/cards/art/offices';
const PIN_FOLDER = 'packages/cards/art/pins';
/** The root attribute that marks a copy, with the space before it. */
const PLACEHOLDER_OF = / data-placeholder-of="([^"]*)"/g;
/** Each drawn relative and the files that copy it until their own drawing exists. */
const PLACEHOLDERS: Readonly<Record<string, readonly string[]>> = {
  'county-treasurer': ['state-treasurer', 'county-assessor', 'board-of-review', 'pension-board'],
  'school-board': ['state-education-board', 'community-college-board'],
  'water-district-board': ['soil-water-conservation-board'],
  'utility-commission': ['public-power-board', 'coop-board', 'oil-gas-land-commission'],
  'city-council': [
    'congress',
    'legislature',
    'county-commission',
    'township-board',
    'state-appellate-judge',
    'trial-judge',
    'governor',
    'county-executive',
    'mayor',
    'statewide-executive-other',
    'attorney-general',
    'district-attorney',
    'secretary-of-state',
    'county-clerk',
    'city-officer',
    'county-row-other',
    'insurance-commissioner',
    'labor-commissioner',
    'hospital-district-board',
    'transit-board',
    'fire-district-board',
    'special-district-other',
    'party-committee',
    'us-president',
    'us-vice-president',
  ],
};

describe('office art and data', () => {
  it('office art parity finds every problem', () => {
    const problems = officeArtParityProblems({
      illustrationIds: ['a', 'b'],
      officeFiles: ['a.svg', 'c.svg'],
      pinFiles: ['a.svg', 'b.svg'],
    });
    expect(problems).toEqual([
      'art/offices has no file for the illustration b',
      'art/offices/c.svg is not named by an illustration id',
    ]);
  });

  it('parity passes when the files are the ids', () => {
    expect(
      officeArtParityProblems({
        illustrationIds: ['a', 'b'],
        officeFiles: ['a.svg', 'b.svg'],
        pinFiles: ['b.svg', 'a.svg'],
      }),
    ).toEqual([]);
  });

  it('reads the illustration ids', () => {
    const text = [
      '# Fixture office types.',
      '- id: fixture-senate',
      "  name: 'Fixture senator'",
      '  illustration: fixture-chamber',
      '- id: fixture-house',
      "  name: 'Fixture representative'",
      '  illustration: fixture-chamber',
      '- id: fixture-clerk',
      '  illustration: fixture-clerk',
      '',
    ].join('\n');
    expect(readIllustrationIds(text)).toEqual(['fixture-chamber', 'fixture-clerk']);
    expect(() => readIllustrationIds(text.replace('  illustration: fixture-clerk\n', ''))).toThrow(
      'line 8',
    );
    expect(() =>
      readIllustrationIds(text.replace('  illustration: fixture-clerk', '  illustration: Clerk')),
    ).toThrow('line 9');
  });

  it('reads the data file', () => {
    const ids = readIllustrationIds(readFileSync(join(ROOT, 'data', 'office-types.yaml'), 'utf8'));
    expect(ids).toHaveLength(41);
    expect(ids).toContain('congress');
    expect(ids).toContain('city-council');
  });

  it('office and pin files are the illustration ids', () => {
    const ids = readIllustrationIds(readFileSync(join(ROOT, 'data', 'office-types.yaml'), 'utf8'));
    expect(ids).toHaveLength(41);
    expect(
      officeArtParityProblems({
        illustrationIds: ids,
        officeFiles: readdirSync(join(ROOT, OFFICE_ART_FOLDER)),
        pinFiles: readdirSync(join(ROOT, PIN_FOLDER)),
      }),
    ).toEqual([]);
  });

  it('placeholders copy their relative', () => {
    const expected = Object.fromEntries(
      Object.entries(PLACEHOLDERS).flatMap(([relative, placeholders]) =>
        placeholders.map((placeholder) => [placeholder, relative]),
      ),
    );
    expect(Object.keys(expected)).toHaveLength(35);
    for (const folder of [OFFICE_ART_FOLDER, PIN_FOLDER]) {
      const found: Record<string, string> = {};
      for (const file of readdirSync(join(ROOT, folder)).sort()) {
        const text = readFileSync(join(ROOT, folder, file), 'utf8');
        const marks = [...text.matchAll(PLACEHOLDER_OF)];
        expect(marks.length, `${folder}/${file}`).toBeLessThanOrEqual(1);
        const relative = marks[0]?.[1];
        if (relative === undefined) continue;
        found[file.replace(/\.svg$/, '')] = relative;
        const original = readFileSync(join(ROOT, folder, `${relative}.svg`), 'utf8');
        // The copy differs from its relative by the one attribute, and a relative is no copy.
        expect(original, `${folder}/${relative}.svg`).not.toContain('data-placeholder-of');
        expect(text.replace(PLACEHOLDER_OF, ''), `${folder}/${file}`).toBe(original);
      }
      // Every copy left is one the table allows, with its relative (CARD-office-art); none left passes.
      for (const [placeholder, relative] of Object.entries(found)) {
        expect(expected[placeholder], `${folder}/${placeholder}.svg`).toBe(relative);
      }
    }
  });
});

describe('votes model codes', () => {
  it('votes model office types equal the data file', () => {
    // The record starts of the office types file, read with the illustration reader's line format.
    const ids = readFileSync(join(ROOT, 'data', 'office-types.yaml'), 'utf8')
      .split('\n')
      .flatMap((line) => {
        const id = OFFICE_TYPE_START.exec(line)?.[1];
        return id === undefined ? [] : [id];
      });
    expect(ids).toHaveLength(48);
    expect(ids.sort()).toEqual(VOTES_MODEL_CODES.office_type);
  });
});

/** A translated string joined with `+`, either side of it. */
const PLUS_JOIN = /\bt\([^)]*\)\s*\+|\+\s*t\(/;
/** A `t()` call inside a template literal's placeholder. */
const TEMPLATE_JOIN = /\$\{[^}]*\bt\(/;

/** The line numbers (from 1) of `source` that join a translated string to another string (D-277). */
function altTextJoins(source: string): number[] {
  return source
    .split('\n')
    .flatMap((line, index) =>
      PLUS_JOIN.test(line) || TEMPLATE_JOIN.test(line) ? [index + 1] : [],
    );
}

/** The card model files: every `.ts` file under the model folder that is not a test. */
function cardModelFiles(): string[] {
  return filesUnder(`${CARDS_SRC}/model`).filter(
    (file) => file.endsWith('.ts') && !file.endsWith('.test.ts'),
  );
}

describe('alt text joins', () => {
  it('finds a translated string joined with a plus', () => {
    expect(altTextJoins("const a = t('x') + ' ' + t('y');")).toEqual([1]);
  });

  it('finds a translated string inside a template literal', () => {
    expect(altTextJoins("const a = `${t('x')} ${t('y')}`;")).toEqual([1]);
  });

  it('accepts a key built inside the argument', () => {
    expect(altTextJoins('t(`common:issueShort.${key}`)')).toEqual([]);
  });

  it('accepts sentences joined as a list', () => {
    expect(altTextJoins("sentences.join(' ')")).toEqual([]);
  });

  it('no card model joins a translated string', () => {
    const files = cardModelFiles();
    expect(files).toContain(`${CARDS_SRC}/model/run-against.ts`);
    const offenders = files.flatMap((file) =>
      altTextJoins(readFileSync(join(ROOT, file), 'utf8')).map((line) => `${file}:${String(line)}`),
    );
    expect(offenders).toEqual([]);
  });
});

/** The worker files that build or pass the `legal` handle, which the scan leaves out. */
const LEGAL_HANDLE_FILES: ReadonlySet<string> = new Set([
  'apps/worker/src/lib/storage.ts',
  'apps/worker/src/main.ts',
  'apps/worker/src/context.ts',
  'apps/worker/src/env.ts',
]);
/** The only files that reach the `legal` bucket: the hold and its destroy (D-491). */
const LEGAL_FILES: ReadonlySet<string> = new Set([
  'apps/worker/src/jobs/legal/hold.ts',
  'apps/worker/src/jobs/legal/hold-steps.ts',
  'apps/worker/src/jobs/legal/destroy.ts',
]);
/** `storage.legal`, `storage?.legal`, or `legal` destructured from a `storage` object. */
const LEGAL_HANDLE = /\bstorage\??\.legal\b|\{[^}]*\blegal\b[^}]*\}\s*=\s*[\w.?]*\bstorage\b/;
const GET_OBJECT = /\bGetObject(?:Command)?\b/g;
const GET_OBJECT_IMPORT = /^import \{[^}]*\bGetObjectCommand\b[^}]*\} from/gm;

/** The text of `export async function <name>(` up to its closing brace at the start of a line. */
function functionBody(source: string, name: string): string | null {
  const start = source.indexOf(`export async function ${name}(`);
  if (start < 0) {
    return null;
  }
  const end = source.indexOf('\n}\n', start);
  return end < 0 ? null : source.slice(start, end + 2);
}

/** Every non-test `.ts` file of the worker and the API but those that build or pass the handle. */
function legalScanFiles(): string[] {
  return [...filesUnder('apps/worker/src'), ...filesUnder('apps/api/src')].filter(
    (file) =>
      file.endsWith('.ts') &&
      !file.endsWith('.test.ts') &&
      !LEGAL_HANDLE_FILES.has(file) &&
      !file.startsWith('apps/worker/src/testing/'),
  );
}

describe('held objects are never read', () => {
  it('finds the handle written three ways', () => {
    expect(LEGAL_HANDLE.test('const legal = ctx.storage.legal;')).toBe(true);
    expect(LEGAL_HANDLE.test('input.storage?.legal')).toBe(true);
    expect(LEGAL_HANDLE.test('const { media, legal } = ctx.storage;')).toBe(true);
    expect(LEGAL_HANDLE.test('ctx.storage.media; // a legal hold')).toBe(false);
  });

  it('cuts out one exported function', () => {
    const source = 'export async function a() {\n  x;\n}\n\nexport async function b() {\n  y;\n}\n';
    expect(functionBody(source, 'b')).toBe('export async function b() {\n  y;\n}');
    expect(functionBody(source, 'c')).toBeNull();
  });

  it('held objects are never read', () => {
    const files = legalScanFiles();
    for (const file of LEGAL_FILES) {
      expect(files, file).toContain(file);
    }
    // The handle appears only in the legal-hold job files, never in the API.
    const holders = files.filter((file) =>
      LEGAL_HANDLE.test(readFileSync(join(ROOT, file), 'utf8')),
    );
    expect(holders.sort()).toEqual([...LEGAL_FILES].sort());
    // Within them, GetObject is called only by the copy verification; the command's import is the
    // one mention outside it.
    for (const file of LEGAL_FILES) {
      const source = readFileSync(join(ROOT, file), 'utf8');
      const all = source.match(GET_OBJECT)?.length ?? 0;
      const inCopy = functionBody(source, 'copyAndVerify')?.match(GET_OBJECT)?.length ?? 0;
      const imports = source.match(GET_OBJECT_IMPORT)?.length ?? 0;
      expect(all - inCopy - imports, file).toBe(0);
    }
    const steps = readFileSync(join(ROOT, 'apps/worker/src/jobs/legal/hold-steps.ts'), 'utf8');
    expect(functionBody(steps, 'copyAndVerify')).toMatch(
      /new GetObjectCommand\(\{ Bucket: legal\.bucket/,
    );
  });
});

/** The tree-model packages no manifest may name: the evaluator is our own (D-289). */
const TREE_PACKAGE_NAMES: ReadonlySet<string> = new Set(['ml-cart', 'ml-random-forest']);
const TREE_PACKAGE_PATTERN = /(^|[@/_-])(lightgbm|xgboost|catboost|treelite|m2cgen)([/_-]|$)/i;
const DEPENDENCY_FIELDS = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
] as const;

/** Whether `name` is a tree-model package. */
function isTreePackage(name: string): boolean {
  return TREE_PACKAGE_NAMES.has(name) || TREE_PACKAGE_PATTERN.test(name);
}

/** The root manifest and every workspace package's manifest (`apps/*`, `packages/*`, `pipeline`). */
function workspaceManifests(): string[] {
  const found = ['package.json'];
  for (const folder of ['apps', 'packages']) {
    for (const entry of readdirSync(join(ROOT, folder), { withFileTypes: true })) {
      const manifest = join(folder, entry.name, 'package.json');
      if (entry.isDirectory() && existsSync(join(ROOT, manifest))) {
        found.push(manifest);
      }
    }
  }
  found.push('pipeline/package.json');
  return found;
}

describe('no tree package', () => {
  it('flags the tree-model packages by name', () => {
    for (const name of ['lightgbm', '@wlearn/lightgbm', 'xgboost-node', 'ml-random-forest']) {
      expect(isTreePackage(name), name).toBe(true);
    }
    for (const name of ['onnxruntime-node', 'lodash', 'light-my-request']) {
      expect(isTreePackage(name), name).toBe(false);
    }
  });

  it('no tree package', () => {
    const manifests = workspaceManifests();
    expect(manifests).toContain('packages/shared/package.json');
    const offenders = manifests.flatMap((manifest) => {
      const json = JSON.parse(readFileSync(join(ROOT, manifest), 'utf8')) as Record<
        string,
        unknown
      >;
      return DEPENDENCY_FIELDS.flatMap((field) => {
        const deps = json[field];
        return typeof deps === 'object' && deps !== null
          ? Object.keys(deps)
              .filter(isTreePackage)
              .map((name) => `${manifest}: ${name}`)
          : [];
      });
    });
    expect(offenders).toEqual([]);
  });
});

/** Folders a single-writer scan never enters. */
const SCAN_SKIPPED_FOLDERS: ReadonlySet<string> = new Set([
  'testing',
  '__fixtures__',
  'node_modules',
  'dist',
]);
/** Test files, which may check what the module stored. */
const SCAN_SKIPPED_FILE = /\.(test|int\.test|media\.test)\.tsx?$/;

/** Every `.ts` (and, when asked, `.tsx`) file under `dir` that a single-writer scan reads. */
function scannedFiles(dir: string, withTsx: boolean): string[] {
  const extension = withTsx ? /\.tsx?$/ : /\.ts$/;
  const found: string[] = [];
  const visit = (path: string): void => {
    let entries;
    try {
      entries = readdirSync(path, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const child = join(path, entry.name);
      const rel = relative(ROOT, child);
      if (entry.isDirectory()) {
        if (!SCAN_SKIPPED_FOLDERS.has(entry.name) && !SKIPPED_PATHS.has(rel)) {
          visit(child);
        }
      } else if (extension.test(entry.name) && !SCAN_SKIPPED_FILE.test(entry.name)) {
        found.push(rel);
      }
    }
  };
  visit(join(ROOT, dir));
  return found.sort();
}

/** The folders `<root>/<name>/src` of a workspace root such as `apps`. */
function srcFolders(root: string): string[] {
  return readdirSync(join(ROOT, root), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(ROOT, root, entry.name, 'src')))
    .map((entry) => `${root}/${entry.name}/src`);
}

/** Source text without block comments, then without line comments not preceded by `:`. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

const MESSAGE_WRITES = [
  /\.(insert|update|delete)\(\s*messages\s*\)/g,
  /\b(insert\s+into|update|delete\s+from)\s+messages\b/gi,
  /\b(insert\s+into|update|delete\s+from)\s+\$\{\s*messages\s*\}/gi,
];

/** Every write of the messages table in `text`: a Drizzle insert, update or delete, or SQL text. */
function findMessageWrites(text: string): string[] {
  return MESSAGE_WRITES.flatMap((pattern) => [...text.matchAll(pattern)].map((match) => match[0]));
}

/** A notification sent from SQL. Case-sensitive, so English such as "notify you" never matches. */
const SENDS_EVENT = /pg_notify|\bNOTIFY\b/;
const EMITTER_FILE = 'packages/db/src/realtime.ts';

describe('single writers', () => {
  it('one module writes messages', () => {
    // The helper first: each write form gives one match, and a module call, another table and a
    // comment give none.
    expect(findMessageWrites("db.update(messages).set({ status: 'sent' })")).toHaveLength(1);
    expect(findMessageWrites("sql`update messages set status = 'sent'`")).toHaveLength(1);
    expect(findMessageWrites('sql`delete from ${messages} where id = ${id}`')).toHaveLength(1);
    expect(findMessageWrites('markMessageDelivered(tx, id, media)')).toEqual([]);
    expect(findMessageWrites('db.update(messagesStats)')).toEqual([]);
    expect(
      findMessageWrites(stripComments('// update messages through the module\nconst a = 1;')),
    ).toEqual([]);

    const files = scannedFiles('apps/worker/src', false);
    expect(files).toContain('apps/worker/src/jobs/cleanup/retention.ts');
    const offenders = files.flatMap((file) =>
      findMessageWrites(stripComments(readFileSync(join(ROOT, file), 'utf8'))).map(
        (match) => `${file}: ${match}`,
      ),
    );
    expect(offenders).toEqual([]);
  });

  it('one emitter sends events', () => {
    // The pattern first: a pg_notify call and a NOTIFY statement match; LISTEN and UNLISTEN do not.
    expect(SENDS_EVENT.test('sql`select pg_notify(${c}, ${p})`')).toBe(true);
    expect(SENDS_EVENT.test('sql`NOTIFY os_events`')).toBe(true);
    expect(SENDS_EVENT.test("'LISTEN os_events'")).toBe(false);
    expect(SENDS_EVENT.test("'UNLISTEN *'")).toBe(false);

    const files = [...srcFolders('apps'), ...srcFolders('packages'), 'scripts'].flatMap((dir) =>
      scannedFiles(dir, true),
    );
    expect(files).toContain(EMITTER_FILE);
    expect(files).not.toContain('packages/shared/src/api/index.ts');
    const senders = files.filter((file) =>
      SENDS_EVENT.test(stripComments(readFileSync(join(ROOT, file), 'utf8'))),
    );
    expect(senders).toEqual([EMITTER_FILE]);
  });
});
