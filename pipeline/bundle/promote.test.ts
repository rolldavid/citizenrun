import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultCliDeps, main } from '../cli.ts';
import type { CliDeps } from '../cli.ts';
import { pointerDecision } from './promote.ts';

const MONEY = '20261204T120000Z-money';
const FULL = '20261204T120000Z-full';

let errors: string[] = [];

beforeEach(() => {
  errors = [];
  vi.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => {
    errors.push(parts.map(String).join(' '));
  });
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Argument errors end before the environment is read. */
function deps(): CliDeps {
  return {
    ...defaultCliDeps(),
    validateDataFiles: () => Promise.resolve(),
    loadEnv: () => {
      throw new Error('an argument error reads no environment');
    },
  };
}

describe('promote on the command line', () => {
  it('promote --version <v> with neither --from nor --pack exits 2 naming both', async () => {
    expect(await main(['promote', '--version', MONEY], deps())).toBe(2);
    const printed = errors.join('\n');
    expect(printed).toContain('--from <dir>');
    expect(printed).toContain('--pack <dir>');
  });

  it('--pack with a -money version exits 2', async () => {
    expect(await main(['promote', '--version', MONEY, '--pack', '/tmp/x'], deps())).toBe(2);
    expect(errors.join('\n')).toContain('--from only');
  });

  it('--from and --pack together exit 2', async () => {
    expect(
      await main(['promote', '--version', MONEY, '--from', '/tmp/a', '--pack', '/tmp/b'], deps()),
    ).toBe(2);
  });

  it('a version that is not a published version, or one of a kind this build does not promote, exits 2', async () => {
    for (const version of ['sample-20261204T120000Z-money', '20261204T120000Z-records', 'x']) {
      expect(await main(['promote', '--version', version, '--from', '/tmp/a'], deps())).toBe(2);
    }
    expect(await main(['promote', '--version', FULL, '--from', '/tmp/a'], deps())).toBe(2);
    expect(await main(['promote', '--version', FULL, '--pack', '/tmp/a'], deps())).toBe(2);
  });

  it('an unknown option or a state exits 2', async () => {
    expect(
      await main(['promote', '--version', MONEY, '--from', '/tmp/a', '--kind', 'money'], deps()),
    ).toBe(2);
    expect(
      await main(['promote', '--version', MONEY, '--from', '/tmp/a', '--state', 'NC'], deps()),
    ).toBe(2);
  });
});

describe('pointerDecision', () => {
  it('writes over an absent or older pointer and keeps one of the same or a newer version', () => {
    expect(pointerDecision(null, MONEY)).toBe('write');
    expect(pointerDecision({ version: '20261127T120000Z-money' }, MONEY)).toBe('write');
    expect(pointerDecision({ version: MONEY }, MONEY)).toBe('keep_newer');
    expect(pointerDecision({ version: '20261211T120000Z-money' }, MONEY)).toBe('keep_newer');
  });
});
