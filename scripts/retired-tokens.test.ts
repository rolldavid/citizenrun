import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import * as shared from '@citizenrun/shared';
import { repoRoot } from './lib/repo-root.ts';

// TEST-design-tokens: no retired token (D-903, D-906, D-907, D-1094) comes back. A retired name is neither
// defined nor read in the app's source, the shared design module or the cards package; a test that
// asserts a name's absence is the one place it may be written.

const ROOT = repoRoot();
/** The folders that define or read design values. */
const SCANNED = ['apps/mobile/src', 'packages/shared/src', 'packages/cards/src'];
const SCANNED_FILE = /\.(?:tsx?|jsx?|json|svg|css)$/;
const SKIPPED_DIRS: ReadonlySet<string> = new Set(['node_modules', 'dist', '.expo']);
const TEST_FILE = /\.test\.tsx?$/;
/** A line of a test that asserts something is not there. */
const ABSENCE =
  /\.not\.|toBeUndefined\(|toBe\(false\)|toBeFalsy\(|toHaveLength\(0\)|toEqual\(\[\]\)/;

/** One retired name and how it would be written if it were defined or read. */
type Retired = { readonly name: string; readonly pattern: RegExp };

export const RETIRED: readonly Retired[] = [
  { name: 'BONE', pattern: /\bBONE\b|\bbone\s*:|\.bone\b|['"`]bone['"`]/ },
  { name: 'radius.tag', pattern: /\bradius\s*\.\s*tag\b|\bradius\s*\[\s*['"`]tag['"`]\s*\]/ },
  { name: 'the dotted rule', pattern: /\bdotted(?:Square|Pitch)\b/ },
  {
    name: 'the ring tick geometry',
    pattern: /\b(?:tickShare|innerShare|outerShare)\b|\bring\.ticks\b/,
  },
  { name: 'ringStagger', pattern: /\bringStagger\b/ },
  { name: 'distance.press', pattern: /\bdistance\s*\.\s*press\b/ },
  { name: 'rotate.run', pattern: /\brotate\s*\.\s*run\b/ },
  {
    name: 'the mono family, stack and role',
    pattern: /\.mono\b|\bmono\s*:|['"`]mono['"`]|\bfont-mono\b|ChivoMono|Chivo Mono/,
  },
  { name: 'monoLabel', pattern: /\bmonoLabel\b/ },
  { name: 'SpecialGothic', pattern: /SpecialGothic|Special Gothic/ },
  { name: 'meterPip', pattern: /\bmeterPip\w*/ },
  { name: 'pipStagger', pattern: /\bpipStagger\b/ },
  { name: 'artNeutral', pattern: /\bartNeutral\b/ },
  { name: 'data-crop', pattern: /\bdata-crop\b|\bCROP_RANGE\b/ },
  { name: 'OfficeHeroCanvas', pattern: /\bOfficeHeroCanvas\b|\bofficeHeroHeight\b/ },
  {
    name: 'the monogram',
    pattern: /\bMONOGRAM\b|\bmonogramRail\b|\bappIconLetters\b|['"`]monogram['"`]/,
  },
];

/** One place a retired name is written. */
export type Hit = { readonly file: string; readonly line: number; readonly name: string };

/** The source with its comments blanked, line numbers kept; a `//` inside a URL is not a comment. */
export function withoutComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ' '))
    .replace(/(^|[\s;{}(),])\/\/.*$/gm, '$1');
}

function filesUnder(dir: string): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return entries.flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return SKIPPED_DIRS.has(entry.name) ? [] : filesUnder(path);
    }
    return SCANNED_FILE.test(entry.name) ? [path] : [];
  });
}

/** Every line under `root` that defines or reads a retired name, but a test's absence assertion. */
export function findRetired(root: string, dirs: readonly string[] = SCANNED): Hit[] {
  const hits: Hit[] = [];
  for (const dir of dirs) {
    for (const path of filesUnder(join(root, dir))) {
      const file = relative(root, path).split(sep).join('/');
      const isTest = TEST_FILE.test(file);
      const lines = withoutComments(readFileSync(path, 'utf8')).split('\n');
      lines.forEach((text, index) => {
        if (isTest && ABSENCE.test(text)) {
          return;
        }
        for (const { name, pattern } of RETIRED) {
          if (pattern.test(text)) {
            hits.push({ file, line: index + 1, name });
          }
        }
      });
    }
  }
  return hits;
}

/** Every key path of a value, as `a.b.c`, walking plain objects only. */
function keyPaths(value: unknown, prefix = ''): string[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return [];
  }
  return Object.entries(value).flatMap(([key, inner]) => {
    const path = prefix === '' ? key : `${prefix}.${key}`;
    return [path, ...keyPaths(inner, path)];
  });
}

const temporary: string[] = [];

function plant(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), 'retired-tokens-'));
  temporary.push(root);
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), content);
  }
  return root;
}

afterEach(() => {
  for (const root of temporary.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe('retired tokens', () => {
  it('no retired name is defined or read in the app, the shared design module or the cards package', () => {
    expect(findRetired(ROOT)).toEqual([]);
  });

  it('the shared design module defines no retired token', () => {
    const tables = {
      color: shared.color,
      fixed: shared.fixed,
      radius: shared.radius,
      rule: shared.rule,
      space: shared.space,
      size: shared.size,
      motion: shared.motion,
      typeRoles: shared.typeRoles,
      FONT_FILES: shared.FONT_FILES,
      FONT_CSS: shared.FONT_CSS,
      FONT_STACKS: shared.FONT_STACKS,
      issue: shared.issue,
    };
    const paths = keyPaths(tables);
    const retiredKey =
      /(?:^|\.)(?:bone|BONE|dottedSquare|dottedPitch|tickShare|innerShare|outerShare|ringStagger|pipStagger|monoLabel|artNeutral|meterPip\w*|mono|monogramRail|appIconLetters)$/;
    expect(paths.filter((path) => retiredKey.test(path))).toEqual([]);
    expect(paths).not.toContain('radius.tag');
    expect(paths).not.toContain('size.ring.ticks');
    expect(paths).not.toContain('motion.distance.press');
    expect(paths).not.toContain('motion.rotate.run');
    expect(paths.filter((path) => /^issue\.[^.]+\.on$/.test(path))).toEqual([]);
    expect(
      Object.keys(shared).filter((name) =>
        /^(?:BONE|CROP_RANGE|OfficeHeroCanvas|MONOGRAM)$/.test(name),
      ),
    ).toEqual([]);
  });

  it('catches a planted definition and a planted read, in source and in a test', () => {
    const root = plant({
      'packages/shared/src/design/tokens.ts': "export const BONE = '#F3F1EA';\n",
      'apps/mobile/src/ui/components/meter.tsx':
        'export const gap = motion.duration.pipStagger;\nexport const h = size.meterPipFeed;\n',
      'packages/cards/src/regions/office-top.tsx':
        "export const crop = node.getAttribute('data-crop');\n",
      'apps/mobile/src/ui/components/text.test.tsx': 'const role = typeRoles.monoLabel;\n',
      'apps/mobile/src/ui/shells/rail.tsx': 'export const cap = size.monogramRail;\n',
    });
    expect(findRetired(root)).toEqual([
      { file: 'apps/mobile/src/ui/components/meter.tsx', line: 1, name: 'pipStagger' },
      { file: 'apps/mobile/src/ui/components/meter.tsx', line: 2, name: 'meterPip' },
      { file: 'apps/mobile/src/ui/components/text.test.tsx', line: 1, name: 'monoLabel' },
      { file: 'apps/mobile/src/ui/shells/rail.tsx', line: 1, name: 'the monogram' },
      { file: 'packages/shared/src/design/tokens.ts', line: 1, name: 'BONE' },
      { file: 'packages/cards/src/regions/office-top.tsx', line: 1, name: 'data-crop' },
    ]);
  });

  it('lets a test assert a retired name is absent, and ignores comments', () => {
    const root = plant({
      'packages/shared/src/design/css.test.ts': "expect(light.has('font-mono')).toBe(false);\n",
      'packages/cards/src/art.test.ts': "expect(svg).not.toContain('data-crop');\n",
      'apps/mobile/src/ui/a.ts':
        '// the old ring had a ringStagger\n/* and a\n monoLabel role */\nexport const url = "https://example.test/x";\n',
    });
    expect(findRetired(root)).toEqual([]);
  });

  it('does not take a test absence assertion for permission outside a test', () => {
    const root = plant({
      'apps/mobile/src/ui/a.ts':
        'export const ok = Boolean(typeRoles.monoLabel) === false; // .not.\n',
    });
    expect(findRetired(root)).toEqual([
      { file: 'apps/mobile/src/ui/a.ts', line: 1, name: 'monoLabel' },
    ]);
  });

  it('blanks comments without moving lines', () => {
    expect(withoutComments('a\n/* b\nc */ d\ne // f').split('\n')).toEqual([
      'a',
      '    ',
      '     d',
      'e ',
    ]);
  });
});
