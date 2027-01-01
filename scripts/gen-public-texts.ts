// Writes the repository texts the website serves as they are, at /crawl-policy.txt and
// /notices.txt:
//   pnpm gen:texts
// The crawl policy is a copy. The notices are NOTICE and THIRD_PARTY_NOTICES.md, followed by every
// licence file they name, so they can be read without the repository. One of those files comes out of
// the messaging package: the notices of the libraries compiled into the encryption.
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packedFiles } from './lib/packed-file.ts';
import { repoRoot } from './lib/repo-root.ts';

export const CRAWL_POLICY_TEXT = 'apps/mobile/public/crawl-policy.txt';
export const NOTICES_TEXT = 'apps/mobile/public/notices.txt';

export const ENCRYPTION_NOTICES = 'vendor/messaging-notices.txt';

/** The file of the messaging package that holds them, from the first version on that has it. */
const PACKED_NOTICES = 'THIRD_PARTY_NOTICES.txt';
/**
 * The encryption files for which ENCRYPTION_NOTICES was written by hand, out of the lockfiles they were
 * built with: their package did not carry the text yet.
 */
const WRITTEN_FOR: readonly string[] = [
  'citizenrun-key-log-0.1.4.tgz',
  'citizenrun-messaging-0.2.0-preview.6.4.tgz',
  'citizenrun-messaging-checks-0.2.2.tgz',
  'protected-core-web 37c43fa86ece',
];

/** A licence file as the notices name it: `text in` and its path in backticks. */
const LICENCE_FILE = /\btext in `([^`]+)`/g;
const RULE = '='.repeat(72);

/** The licence files the notices name, each once, in the order they are named. */
export function licenceFilesOf(notices: string): string[] {
  return [...new Set([...notices.matchAll(LICENCE_FILE)].map((match) => match[1] ?? ''))];
}

/** The notices as one text: ours, the third parties', then the licence files under their paths. */
export function noticesText(
  notice: string,
  thirdParty: string,
  licences: readonly { path: string; text: string }[],
): string {
  const parts = [notice.trim(), thirdParty.trim()];
  for (const { path, text } of licences) {
    parts.push(`${RULE}\n${path}\n${RULE}`, text.replace(/\r\n/g, '\n').trim());
  }
  return `${parts.join('\n\n')}\n`;
}

/**
 * The notices of the encryption: the package's own, or the kept text when it was written for exactly
 * these files. Encryption without notices is an error.
 */
export function encryptionNotices(
  files: readonly string[],
  packed: string | null,
  kept: string,
): string {
  if (packed !== null) {
    return packed;
  }
  const others = files.filter((file) => !WRITTEN_FOR.includes(file));
  if (others.length > 0 || kept.trim() === '') {
    throw new Error(
      `no licence notices for the encryption (${others.join(', ') || ENCRYPTION_NOTICES}): take a messaging package that carries ${PACKED_NOTICES}`,
    );
  }
  return kept;
}

/** The files in `vendor/` that hold compiled encryption, and the notices their package brings. */
async function vendored(root: string): Promise<{ files: string[]; packed: string | null }> {
  const folder = join(root, 'vendor');
  const packages = (await readdir(folder)).filter((name) => name.endsWith('.tgz')).sort();
  const sums = await readFile(join(folder, 'protected-core-web/SHA256SUMS'));
  const mark = createHash('sha256').update(sums).digest('hex').slice(0, 12);
  const messaging = packages.filter((name) => /^citizenrun-messaging-\d/.test(name));
  const [only] = messaging;
  if (only === undefined || messaging.length > 1) {
    throw new Error('vendor/ has to hold one messaging package');
  }
  const found = packedFiles(await readFile(join(folder, only))).get(PACKED_NOTICES);
  return {
    files: [...packages, `protected-core-web ${mark}`],
    packed: found?.toString('utf8') ?? null,
  };
}

/** The texts, keyed by the path they are written to. */
export async function publicTexts(root: string): Promise<ReadonlyMap<string, string>> {
  const read = (path: string): Promise<string> => readFile(join(root, path), 'utf8');
  const thirdParty = await read('THIRD_PARTY_NOTICES.md');
  const { files, packed } = await vendored(root);
  const encryption = encryptionNotices(files, packed, await read(ENCRYPTION_NOTICES));
  const named = licenceFilesOf(thirdParty);
  if (!named.includes(ENCRYPTION_NOTICES)) {
    throw new Error(`THIRD_PARTY_NOTICES.md does not name ${ENCRYPTION_NOTICES}`);
  }
  const licences = await Promise.all(
    named.map(async (path) => ({
      path,
      text: path === ENCRYPTION_NOTICES ? encryption : await read(path),
    })),
  );
  return new Map([
    [ENCRYPTION_NOTICES, encryption],
    [CRAWL_POLICY_TEXT, await read('docs/crawl-policy.md')],
    [NOTICES_TEXT, noticesText(await read('NOTICE'), thirdParty, licences)],
  ]);
}

const entry = process.argv[1];
if (entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url)) {
  const root = repoRoot();
  for (const [path, text] of await publicTexts(root)) {
    await writeFile(join(root, path), text, 'utf8');
  }
}
