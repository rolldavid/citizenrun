import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { joinedPageAt, joinedListOf, scriptPreloads, withJoinedScript } from './joined-scripts.ts';

const SCRIPT = `/_expo/static/js/first/explore-${'0a'.repeat(16)}.js`;
const LIBRARY = `/_expo/static/js/web/maplibre-gl-${'0b'.repeat(16)}.js`;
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

describe('joinedListOf', () => {
  it('reads the list of the export', async () => {
    const logger = { warn: vi.fn() };
    const pages = [
      { paths: ['/explore'], query: ['view'], script: SCRIPT, preload: [LIBRARY] },
      { paths: ['/explore'], script: SCRIPT },
    ];
    writeList({ version: 1, pages });
    await expect(joinedListOf(root, logger)).resolves.toMatchObject({ pages, otherWaysIn: 0 });
    writeList({ version: 1, otherWaysIn: 2, pages });
    await expect(joinedListOf(root, logger)).resolves.toMatchObject({ otherWaysIn: 2 });
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('is empty, with a word in the log, for no list or one that names another address', async () => {
    const logger = { warn: vi.fn() };
    await expect(joinedListOf(root, logger)).resolves.toEqual({ pages: [], otherWaysIn: 0 });
    const elsewhere = 'https://other.example.test/x.js';
    writeList({ version: 1, pages: [{ paths: ['/explore'], script: elsewhere }] });
    await expect(joinedListOf(root, logger)).resolves.toEqual({ pages: [], otherWaysIn: 0 });
    const pages = [{ paths: ['/explore'], script: SCRIPT, preload: [elsewhere] }];
    writeList({ version: 1, pages });
    await expect(joinedListOf(root, logger)).resolves.toEqual({ pages: [], otherWaysIn: 0 });
    expect(logger.warn).toHaveBeenCalledTimes(3);
  });
});

describe('joinedPageAt', () => {
  const map = { paths: ['/explore'], query: ['view', 'office'] };
  const list = { paths: ['/explore'] };
  const at = (path: string, query = ''): unknown =>
    joinedPageAt([map, list], path, new URLSearchParams(query));

  it('gives the page of the query only to an address that has one of its names', () => {
    expect(at('/explore', 'view=map')).toBe(map);
    expect(at('/explore', 'office=0190')).toBe(map);
    expect(at('/explore')).toBe(list);
    expect(at('/explore', 'q=mayor')).toBe(list);
    expect(at('/office/mayor', 'view=map')).toBeNull();
  });
});

it('names the joined file and the library after it, and has the browser fetch neither yet', () => {
  expect(withJoinedScript(ENTRY, SCRIPT, [LIBRARY])).toBe(
    `${ENTRY}<template data-os-joined="${SCRIPT}" data-os-soon="${LIBRARY}"></template>`,
  );
});

it('names the joined file behind the last script of the app, and nowhere without the app', () => {
  const other = '<script src="/other.js"></script>';
  expect(withJoinedScript(`<body>${ENTRY}${ENTRY}${other}</body>`, SCRIPT)).toBe(
    `<body>${ENTRY}${ENTRY}<template data-os-joined="${SCRIPT}"></template>${other}</body>`,
  );
  expect(withJoinedScript(`<body>${other}</body>`, SCRIPT)).toBe(`<body>${other}</body>`);
});

it("links to the app's scripts and then to the joined file, each by the address it is run from", () => {
  const other = '<script src="/other.js"></script>';
  const runtime = '<script src="/_expo/static/js/web/runtime-1.js" defer></script>';
  expect(scriptPreloads(`<body>${runtime}${ENTRY}${other}</body>`, SCRIPT)).toBe(
    '<link rel="preload" as="script" href="/_expo/static/js/web/runtime-1.js" fetchpriority="high">' +
      '<link rel="preload" as="script" href="/_expo/static/js/web/index-1.js" fetchpriority="high">' +
      `<link rel="preload" as="script" href="${SCRIPT}" fetchpriority="low">`,
  );
  expect(scriptPreloads(`<body>${other}</body>`, SCRIPT)).toBe('');
});
