import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { joinedPagesOf, withJoinedScript } from './joined-scripts.ts';

const SCRIPT = `/_expo/static/js/first/explore-${'0a'.repeat(16)}.js`;
const ENTRY = '<script src="/_expo/static/js/web/index-1.js" defer></script>';

let root = '';

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'joined-scripts-'));
  cpSync(join(import.meta.dirname, '__fixtures__/dist'), root, { recursive: true });
  mkdirSync(join(root, '_expo/static/js/first'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const writeList = (list: unknown): void => {
  writeFileSync(join(root, '_expo/static/js/first/pages.json'), JSON.stringify(list));
};

describe('joinedPagesOf', () => {
  it('reads the list of the export', async () => {
    const logger = { warn: vi.fn() };
    const pages = [{ paths: ['/explore'], script: SCRIPT }];
    writeList({ version: 1, pages });
    await expect(joinedPagesOf(root, logger)).resolves.toEqual(pages);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('is empty, with a word in the log, for no list or one that names another address', async () => {
    const logger = { warn: vi.fn() };
    await expect(joinedPagesOf(root, logger)).resolves.toEqual([]);
    const elsewhere = 'https://other.example.test/x.js';
    writeList({ version: 1, pages: [{ paths: ['/explore'], script: elsewhere }] });
    await expect(joinedPagesOf(root, logger)).resolves.toEqual([]);
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });
});

it('names the joined file behind the last script of the app, and nowhere without the app', () => {
  const other = '<script src="/other.js"></script>';
  expect(withJoinedScript(`<body>${ENTRY}${ENTRY}${other}</body>`, SCRIPT)).toBe(
    `<body>${ENTRY}${ENTRY}<script src="${SCRIPT}" defer data-os-joined></script>${other}</body>`,
  );
  expect(withJoinedScript(`<body>${other}</body>`, SCRIPT)).toBe(`<body>${other}</body>`);
});
