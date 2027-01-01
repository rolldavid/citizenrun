import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CRAWL_POLICY_TEXT,
  ENCRYPTION_NOTICES,
  NOTICES_TEXT,
  encryptionNotices,
  licenceFilesOf,
  noticesText,
  publicTexts,
} from './gen-public-texts.ts';
import { repoRoot } from './lib/repo-root.ts';

const ROOT = repoRoot();

function read(path: string): string {
  return readFileSync(join(ROOT, path), 'utf8');
}

describe('the texts the website serves', () => {
  it('are the ones pnpm gen:texts writes', async () => {
    const texts = await publicTexts(ROOT);
    expect([...texts.keys()]).toEqual([ENCRYPTION_NOTICES, CRAWL_POLICY_TEXT, NOTICES_TEXT]);
    for (const [path, text] of texts) {
      expect(read(path), `${path}: run pnpm gen:texts`).toBe(text);
    }
  });

  it('the crawl policy is the published one, word for word', () => {
    expect(read(CRAWL_POLICY_TEXT)).toBe(read('docs/crawl-policy.md'));
  });

  it('the notices hold every licence file they name', () => {
    const files = licenceFilesOf(read('THIRD_PARTY_NOTICES.md'));
    expect(files).toContain('packages/cards/assets/fonts/OFL-PlusJakartaSans.txt');
    expect(files).toContain('packages/shared/src/forms/OFL-NotoSans.txt');
    const notices = read(NOTICES_TEXT);
    for (const file of files) {
      expect(notices, file).toContain(read(file).replace(/\r\n/g, '\n').trim());
    }
  });

  it('the notices name the libraries of the encryption and the source of those under MPL-2.0', () => {
    const notices = read(NOTICES_TEXT);
    for (const name of ['openmls', 'akd_core', 'ml-kem', 'unicode-ident', 'hpke-rs']) {
      expect(notices, name).toMatch(new RegExp(`^${name} \\d+\\.\\d+\\.\\d+$`, 'm'));
    }
    for (const name of ['hpke-rs', 'hpke-rs-crypto', 'hpke-rs-rust-crypto']) {
      expect(notices).toContain(`https://static.crates.io/crates/${name}/${name}-`);
    }
  });

  it('the notices of the encryption are those of its package, once it brings them', () => {
    expect(encryptionNotices(['citizenrun-messaging-9.0.0.tgz'], 'Theirs', 'Kept')).toBe('Theirs');
  });

  it('a kept text counts only for the files it was written for', () => {
    const known = 'citizenrun-messaging-0.2.0-preview.6.4.tgz';
    expect(encryptionNotices([known], null, 'Kept')).toBe('Kept');
    expect(() => encryptionNotices([known], null, '')).toThrow('no licence notices');
    for (const other of ['citizenrun-messaging-9.0.0.tgz', 'protected-core-web 000000000000']) {
      expect(() => encryptionNotices([known, other], null, 'Kept'), other).toThrow(other);
    }
  });

  it('a licence file named twice is written once', () => {
    const named = 'text in `a/OFL.txt`; text in `b/OFL.txt`; text in `a/OFL.txt`';
    expect(licenceFilesOf(named)).toEqual(['a/OFL.txt', 'b/OFL.txt']);
    expect(noticesText('Ours\n', 'Theirs\n', [{ path: 'a/OFL.txt', text: 'Licence\r\n' }])).toBe(
      `Ours\n\nTheirs\n\n${'='.repeat(72)}\na/OFL.txt\n${'='.repeat(72)}\n\nLicence\n`,
    );
  });
});
