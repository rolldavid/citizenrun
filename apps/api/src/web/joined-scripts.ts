import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { Deps } from '../deps.ts';
import { errorClassOf } from '../lib/process-errors.ts';

// The code of the pages people open first, as the export holds it: one file per page beside the
// chunks it is made of. The page names its file, so that code comes beside the app's first file and
// not after it.

const LIST_FILE = '_expo/static/js/first/pages.json';

const ListSchema = z.object({
  version: z.literal(1),
  pages: z.array(
    z.object({
      paths: z.array(z.string().startsWith('/')).min(1),
      script: z.string().regex(/^\/_expo\/static\/js\/first\/[a-z-]+-[0-9a-f]{32}\.js$/),
    }),
  ),
});
export type JoinedPages = z.infer<typeof ListSchema>['pages'];

/** The pages with a joined file. None where the export has no list, and the app then loads as ever. */
export async function joinedPagesOf(
  root: string,
  logger: Pick<Deps['logger'], 'warn'>,
): Promise<JoinedPages> {
  try {
    return ListSchema.parse(JSON.parse(await readFile(join(root, LIST_FILE), 'utf8'))).pages;
  } catch (error) {
    logger.warn('web.joined_scripts_missing', { errorClass: errorClassOf(error) });
    return [];
  }
}

/** The app's own scripts in the export's page. */
const APP_SCRIPT = /<script\b[^>]*\ssrc="\/_expo\/static\/[^"]+"[^>]*><\/script>/gi;

/**
 * The page with one more script behind the app's own, marked for the app's first file, which runs
 * before it and waits for it. A page that loads no app stays as it is.
 */
export function withJoinedScript(indexHtml: string, script: string): string {
  const last = [...indexHtml.matchAll(APP_SCRIPT)].at(-1);
  if (last === undefined) {
    return indexHtml;
  }
  const at = last.index + last[0].length;
  return `${indexHtml.slice(0, at)}<script src="${script}" defer data-os-joined></script>${indexHtml.slice(at)}`;
}
