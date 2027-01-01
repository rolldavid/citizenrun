import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { settings } from '../packages/shared/src/i18n/en/settings.ts';
import { repoRoot } from './lib/repo-root.ts';

// The public documents hold no person's name and no literal of the brand, and cite nothing a
// reader cannot open.

const ROOT = repoRoot();
const DOCUMENTS_DIR = join(ROOT, 'apps/api/assets/documents/en');
const BUNDLE_DIR = join(ROOT, 'packages/db/src/seed/sample-bundle/full');

const DOCUMENTS = readdirSync(DOCUMENTS_DIR)
  .filter((file) => file.endsWith('.md'))
  .sort()
  .map((file) => ({ file, text: readFileSync(join(DOCUMENTS_DIR, file), 'utf8') }));

const ManifestSchema = z.object({
  files: z.array(z.object({ name: z.string(), path: z.string() })),
});
const PersonSchema = z.object({ name: z.string().min(1) });
const BrandSchema = z.object({
  variants: z.record(z.string(), z.object({ displayName: z.string() })),
});

/** The names of two or more words in the sample bundle's people file. */
function peopleNames(): string[] {
  const manifest = ManifestSchema.parse(
    JSON.parse(readFileSync(join(BUNDLE_DIR, 'manifest.json'), 'utf8')),
  );
  return manifest.files
    .filter((entry) => entry.name === 'people')
    .flatMap((entry) =>
      gunzipSync(readFileSync(join(BUNDLE_DIR, entry.path)))
        .toString('utf8')
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => PersonSchema.parse(JSON.parse(line)).name.trim()),
    )
    .filter((name) => /\s/.test(name));
}

describe('the public documents', () => {
  it('are the nine pages', () => {
    expect(DOCUMENTS).toHaveLength(9);
  });

  it('the deletion screen says what a child-safety report keeps in the words of both documents', () => {
    for (const name of ['privacy.md', 'delete-account.md']) {
      const text = DOCUMENTS.find(({ file }) => file === name)?.text;
      expect(text, name).toContain(`\n- ${settings.delete.keptChildSafety}\n`);
    }
  });

  it('the privacy text names the setting for earlier activity as the app does', () => {
    const text = DOCUMENTS.find(({ file }) => file === 'privacy.md')?.text;
    expect(text).toContain(`Turn "${settings.privacy.personalize}" on or off.`);
  });

  it('the privacy text says that a file was looked at by its kind, not that it is safe', () => {
    const text = DOCUMENTS.find(({ file }) => file === 'privacy.md')?.text;
    expect(text).toContain('It does not tell whether a file is safe to open');
  });

  it('no document names a person of the sample bundle', () => {
    const names = peopleNames();
    expect(names.length).toBeGreaterThan(0);
    for (const { file, text } of DOCUMENTS) {
      expect(
        names.filter((name) => text.includes(name)),
        file,
      ).toEqual([]);
    }
  });

  it('no document names an official by title', () => {
    const pattern =
      /\b(Senator|Representative|Rep\.|Governor|Mayor|Commissioner|Judge|Sheriff|Councilmember|Councilor|Treasurer|Clerk)\s+[A-Z][a-z]+\s+[A-Z][a-z]+/;
    for (const { file, text } of DOCUMENTS) {
      expect(pattern.exec(text)?.[0], file).toBeUndefined();
    }
  });

  it('no document carries a brand literal', () => {
    const brand = BrandSchema.parse(JSON.parse(readFileSync(join(ROOT, 'brand.json'), 'utf8')));
    const names = Object.values(brand.variants).map((variant) => variant.displayName);
    expect(names.length).toBeGreaterThan(0);
    for (const { file, text } of DOCUMENTS) {
      expect(
        names.filter((name) => text.includes(name)),
        file,
      ).toEqual([]);
    }
  });

  it('no document cites the plan', () => {
    const pattern = /\b(D|R|O)-\d{3}\b|\bT:\d+|\bP:\d+|\bmilestone \d+|\bCTL-\d+|\bINV-\d+/;
    for (const { file, text } of DOCUMENTS) {
      expect(pattern.exec(text)?.[0], file).toBeUndefined();
    }
  });
});
