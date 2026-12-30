// Writes the two repository texts the website serves as they are, at /crawl-policy.txt and
// /notices.txt:
//   pnpm gen:texts
// The crawl policy is a copy. The notices are NOTICE and THIRD_PARTY_NOTICES.md, followed by every
// licence file they name, so they can be read without the repository.
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { repoRoot } from './lib/repo-root.ts';

export const CRAWL_POLICY_TEXT = 'apps/mobile/public/crawl-policy.txt';
export const NOTICES_TEXT = 'apps/mobile/public/notices.txt';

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

/** Both texts, keyed by the path they are written to. */
export async function publicTexts(root: string): Promise<ReadonlyMap<string, string>> {
  const read = (path: string): Promise<string> => readFile(join(root, path), 'utf8');
  const thirdParty = await read('THIRD_PARTY_NOTICES.md');
  const licences = await Promise.all(
    licenceFilesOf(thirdParty).map(async (path) => ({ path, text: await read(path) })),
  );
  return new Map([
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
