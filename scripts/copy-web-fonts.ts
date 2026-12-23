import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FONT_FILES, FONT_VERSION, SLIDE_FONT_FILES, SLIDE_FONT_VERSION } from '@citizenrun/shared';
import { repoRoot } from './lib/repo-root.ts';

/** The four WOFF2 file names the web export serves, in the order of `FONT_FILES`. */
export const WEB_FONT_FILES: readonly string[] = Object.values(FONT_FILES).map(
  (name) => `${name}.woff2`,
);

/** The WOFF2 files only the slide editor loads. */
export const WEB_SLIDE_FONT_FILES: readonly string[] = SLIDE_FONT_FILES.map(
  (name) => `${name}.woff2`,
);

/**
 * Copies `files` (the four faces of the interface unless given) from `sourceDir` into `targetDir`,
 * creating it and overwriting what
 * is there. Returns the names of the files missing from `sourceDir`; nothing is copied when any is.
 */
export function copyWebFonts(
  sourceDir: string,
  targetDir: string,
  files: readonly string[] = WEB_FONT_FILES,
): string[] {
  const missing = files.filter((name) => !existsSync(join(sourceDir, name)));
  if (missing.length > 0) {
    return missing;
  }
  mkdirSync(targetDir, { recursive: true });
  for (const name of files) {
    copyFileSync(join(sourceDir, name), join(targetDir, name));
  }
  return [];
}

/**
 * Copies the committed fonts to `apps/mobile/public/fonts/<FONT_VERSION>/` (D-526), and those of
 * slides to a folder of their own beside it (D-1084).
 */
export function main(): number {
  const root = repoRoot();
  const sets = [
    { folder: 'fonts', version: FONT_VERSION, files: WEB_FONT_FILES },
    { folder: 'slide-fonts', version: SLIDE_FONT_VERSION, files: WEB_SLIDE_FONT_FILES },
  ];
  let complete = true;
  for (const { folder, version, files } of sets) {
    const sourceDir = join(root, 'packages/cards/assets', folder);
    const targetDir = join(root, 'apps/mobile/public/fonts', version);
    for (const name of copyWebFonts(sourceDir, targetDir, files)) {
      complete = false;
      console.error(`font file missing: packages/cards/assets/${folder}/${name}`);
    }
  }
  return complete ? 0 : 1;
}

const entry = process.argv[1];
if (entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
