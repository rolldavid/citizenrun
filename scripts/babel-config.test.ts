import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repoRoot } from './lib/repo-root.ts';

// apps/mobile/babel.config.cjs writes each value imported by name from the generated API client's
// entry, from the shared package's or the card package's, or from a feature's index, as a request of
// its own, which metro.config.cjs resolves to the file that defines it.

type ProgramPath = { scope: { crawl: () => void; globals: Record<string, unknown> } };
type Babel = {
  transformSync: (
    code: string,
    options: Record<string, unknown>,
  ) => { code?: string | null } | null;
  parseSync: (code: string, options: Record<string, unknown>) => unknown;
  traverse: (ast: unknown, visitor: { Program: (path: ProgramPath) => void }) => void;
};

const APP = join(repoRoot(), 'apps/mobile');
const fromApp = createRequire(join(APP, 'package.json'));
const fromPreset = createRequire(fromApp.resolve('babel-preset-expo'));
const babel = fromPreset('@babel/core') as Babel;

function transform(code: string, cwd = APP): string {
  const result = babel.transformSync(code, {
    filename: join(APP, 'src/lib/sample.ts'),
    cwd,
    root: APP,
    configFile: join(APP, 'babel.config.cjs'),
    caller: { name: 'metro', bundler: 'metro', platform: 'web' },
  });
  return result?.code ?? '';
}

/** The modules the output requires, without Babel's own runtime helpers. */
function requests(code: string): string[] {
  return [...code.matchAll(/require\("([^"]+)"\)/g)]
    .map((match) => match[1] ?? '')
    .filter((request) => !request.startsWith('@babel/runtime/'));
}

describe('babel.config.cjs', () => {
  it('gives each value imported from the client entry a request of its own', () => {
    const code = transform(
      [
        "import { useGetReadyz, createClientError as report } from '@citizenrun/shared/api';",
        'export const used = [useGetReadyz, report];',
      ].join('\n'),
    );
    expect(requests(code)).toEqual([
      '@citizenrun/shared/api/useGetReadyz',
      '@citizenrun/shared/api/createClientError',
    ]);
  });

  it('drops type imports and keeps namespace imports on the entry', () => {
    const code = transform(
      [
        "import type { ReadyzResponse } from '@citizenrun/shared/api';",
        "import { type HealthzResponse, getMe } from '@citizenrun/shared/api';",
        "import * as api from '@citizenrun/shared/api';",
        'export const used = (a: ReadyzResponse, b: HealthzResponse) => [a, b, getMe, api];',
      ].join('\n'),
    );
    expect(requests(code)).toEqual(['@citizenrun/shared/api/getMe', '@citizenrun/shared/api']);
  });

  it('gives each value imported from the shared entry a request of its own', () => {
    const code = transform(
      [
        "import type { Brand } from '@citizenrun/shared';",
        "import { ApiError, type ErrorCode, LIMITS as limits } from '@citizenrun/shared';",
        'export const used = (a: Brand, b: ErrorCode) => [a, b, ApiError, limits];',
      ].join('\n'),
    );
    expect(requests(code)).toEqual([
      '@citizenrun/shared/root/ApiError',
      '@citizenrun/shared/root/LIMITS',
    ]);
  });

  it('gives each value exported again from the shared entry a request of its own', () => {
    const code = transform("export { motion, LIMITS as limits } from '@citizenrun/shared';");
    expect(requests(code)).toEqual([
      '@citizenrun/shared/root/motion',
      '@citizenrun/shared/root/LIMITS',
    ]);
    expect(code).toContain('limits');
  });

  it('gives each value imported from another split entry a request of its own', () => {
    const code = transform(
      [
        "import { illustrationFor } from '@citizenrun/cards';",
        "import { cycleLabel } from '@citizenrun/shared/funding';",
        "import { countClaim } from '@citizenrun/shared/record';",
        "import { type OfficeToggles, useOfficeToggles } from '@/features/office';",
        'export const used = [illustrationFor, cycleLabel, countClaim, useOfficeToggles];',
        'export type Used = OfficeToggles;',
      ].join('\n'),
    );
    expect(requests(code)).toEqual([
      '@citizenrun/cards/root/illustrationFor',
      '@citizenrun/shared/funding/root/cycleLabel',
      '@citizenrun/shared/record/root/countClaim',
      '@/features/office/root/useOfficeToggles',
    ]);
  });

  it('splits the list package and the presenters the same way', () => {
    const code = transform(
      [
        "import { FlashList, useRecyclingState } from '@shopify/flash-list';",
        "import { presentOfficeRow } from '@/ui/present';",
        'export const used = [FlashList, useRecyclingState, presentOfficeRow];',
      ].join('\n'),
    );
    expect(requests(code)).toEqual([
      '@shopify/flash-list/root/FlashList',
      '@shopify/flash-list/root/useRecyclingState',
      '@/ui/present/root/presentOfficeRow',
    ]);
  });

  it('reads a function of uuid as the default export of its own file', () => {
    const code = transform("import { v7 as newId } from 'uuid';\nexport const used = newId();");
    expect(requests(code)).toEqual(['uuid/root/v7']);
    expect(code).toContain('.default');
    expect(code).not.toContain('.v7');
  });

  it('keeps a split entry whole where a load on demand asks for it', () => {
    const code = transform("export const load = () => import('@/features/funding');");
    expect(code).toContain('@/features/funding');
    expect(code).not.toContain('@/features/funding/root');
  });

  it('keeps the shared entry whole in a build of another app', () => {
    const code = transform(
      "import { ApiError } from '@citizenrun/shared';\nexport const used = ApiError;",
      repoRoot(),
    );
    expect(requests(code)).toEqual(['@citizenrun/shared']);
  });

  it('leaves other imports alone', () => {
    const code = transform(
      [
        "import { FinishedActionSlot } from '@/features/auth/root';",
        "import { postMedia } from '@citizenrun/cards/slide';",
        "import { session } from '@/platform/session';",
        'export const used = [FinishedActionSlot, postMedia, session];',
      ].join('\n'),
    );
    expect(requests(code)).toEqual([
      '@/features/auth/root',
      '@citizenrun/cards/slide',
      '@/platform/session',
    ]);
  });
});

/** A module of the app as the web build compiles it, with the React compiler. */
function compiled(file: string): string {
  const result = babel.transformSync(readFileSync(join(APP, file), 'utf8'), {
    filename: join(APP, file),
    cwd: APP,
    root: APP,
    configFile: join(APP, 'babel.config.cjs'),
    caller: { name: 'metro', bundler: 'metro', platform: 'web', supportsReactCompiler: true },
  });
  return result?.code ?? '';
}

/** The names a script reads and declares nowhere. */
function unbound(code: string): string[] {
  const names: string[] = [];
  babel.traverse(babel.parseSync(code, { configFile: false, babelrc: false }), {
    Program: (path) => {
      path.scope.crawl();
      names.push(...Object.keys(path.scope.globals));
    },
  });
  return names.sort();
}

describe('the React compiler', () => {
  it('leaves no name of the on-demand hook without its declaration', () => {
    const code = compiled('src/lib/on-demand.ts');
    // The compiler ran: without it this module would hold what its source says.
    expect(requests(code)).toContain('react/compiler-runtime');
    expect(unbound(code)).toEqual(['Object', 'Symbol', 'exports', 'require']);
  });
});
