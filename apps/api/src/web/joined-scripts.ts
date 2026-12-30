import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { matchesRoutePattern } from '@citizenrun/shared';
import { z } from 'zod';
import type { Deps } from '../deps.ts';
import { errorClassOf } from '../lib/process-errors.ts';

// The code of the pages people open first, as the export holds it: one file per page beside the
// chunks it is made of. The page names its file, so that code comes beside the app's first file and
// not after it.

const LIST_FILE = '_expo/static/js/first/pages.json';

/** An address of a hashed file of the export, as it may stand in a page. */
const chunkPath = z.string().regex(/^\/_expo\/static\/js\/web\/[\w.+[\]()-]+\.js$/);

const ListSchema = z.object({
  version: z.literal(1),
  pages: z.array(
    z.object({
      paths: z.array(z.string().startsWith('/')).min(1),
      query: z.array(z.string().min(1)).min(1).optional(),
      script: z.string().regex(/^\/_expo\/static\/js\/first\/[a-z-]+-[0-9a-f]{32}\.js$/),
      preload: z.array(chunkPath).optional(),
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

/** The joined file of an address: the first row that names its path and asks for no query it lacks. */
export function joinedPageAt<Page extends Pick<JoinedPages[number], 'paths' | 'query'>>(
  pages: readonly Page[],
  path: string,
  query: URLSearchParams,
): Page | null {
  return (
    pages.find(
      (page) =>
        page.paths.some((pattern) => matchesRoutePattern(pattern, path)) &&
        (page.query === undefined || page.query.some((name) => query.has(name))),
    ) ?? null
  );
}

/**
 * The page with one more script behind the app's own, marked for the app's first file, which runs
 * before it and waits for it. Behind it stand the chunks of a library the page needs soon: they are
 * fetched when the app's code is on its way, and nothing waits for them. A page that loads no app
 * stays as it is.
 */
export function withJoinedScript(
  indexHtml: string,
  script: string,
  preload: readonly string[] = [],
): string {
  const last = [...indexHtml.matchAll(APP_SCRIPT)].at(-1);
  if (last === undefined) {
    return indexHtml;
  }
  const at = last.index + last[0].length;
  const soon = preload.map(
    (href) => `<link rel="preload" as="script" href="${href}" fetchpriority="low">`,
  );
  return `${indexHtml.slice(0, at)}<script src="${script}" defer data-os-joined></script>${soon.join('')}${indexHtml.slice(at)}`;
}
