import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FONT_FILES, matchesRoutePattern } from '@citizenrun/shared';
import { z } from 'zod';
import type { Deps } from '../deps.ts';
import { errorClassOf } from '../lib/process-errors.ts';

// The code of the pages people open first, as the export holds it: one file per page beside the
// chunks it is made of. The page names its file, and the app's first file fetches it as it runs.

const LIST_FILE = '_expo/static/js/first/pages.json';

/** An address of a hashed file of the export, as it may stand in a page. */
const chunkPath = z.string().regex(/^\/_expo\/static\/js\/web\/[\w.+[\]()-]+\.js$/);

const ListSchema = z.object({
  version: z.literal(1),
  /** How many ways to sign in the build offers beside email. */
  otherWaysIn: z.union([z.literal(0), z.literal(1), z.literal(2)]).default(0),
  pages: z.array(
    z.object({
      paths: z.array(z.string().startsWith('/')).min(1),
      query: z.array(z.string().min(1)).min(1).optional(),
      script: z.string().regex(/^\/_expo\/static\/js\/first\/[a-z-]+-[0-9a-f]{32}\.js$/),
      preload: z.array(chunkPath).optional(),
    }),
  ),
});
export type JoinedList = Pick<z.infer<typeof ListSchema>, 'pages' | 'otherWaysIn'>;
type JoinedPages = JoinedList['pages'];

/** The pages with a joined file. None where the export has no list, and the app then loads as ever. */
export async function joinedListOf(
  root: string,
  logger: Pick<Deps['logger'], 'warn'>,
): Promise<JoinedList> {
  try {
    return ListSchema.parse(JSON.parse(await readFile(join(root, LIST_FILE), 'utf8')));
  } catch (error) {
    logger.warn('web.joined_scripts_missing', { errorClass: errorClassOf(error) });
    return { pages: [], otherWaysIn: 0 };
  }
}

/** The app's own scripts in the export's page. */
const APP_SCRIPT = /<script\b[^>]*\ssrc="\/_expo\/static\/[^"]+"[^>]*><\/script>/gi;

/** The pages whose first view has no word in ExtraBold. */
const WITHOUT_EXTRA_BOLD: readonly string[] = ['/campaigns', '/chats'];
const EXTRA_BOLD_LINK = new RegExp(`<link\\b[^>]*/${FONT_FILES.extrabold}\\.woff2"[^>]*>\\s*`, 'i');

/**
 * The export's page for these addresses, without the link that loads a face their first view does not
 * use: on a slow line it would come before the app's own code. The app asks for it as it starts.
 */
export function withoutUnusedFace(indexHtml: string, paths: readonly string[]): string {
  return paths.some((path) => WITHOUT_EXTRA_BOLD.includes(path))
    ? indexHtml.replace(EXTRA_BOLD_LINK, '')
    : indexHtml;
}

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
 * The page with the name of its joined file behind the app's own scripts, and of the chunks of a
 * library it needs soon after. The browser fetches neither by itself: on a slow line they would take
 * from the app's first file, and nothing is drawn before that one has run. It reads the names and
 * fetches the file, then the library. A page that loads no app stays as it is.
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
  const soon = preload.length === 0 ? '' : ` data-os-soon="${preload.join(' ')}"`;
  return `${indexHtml.slice(0, at)}<template data-os-joined="${script}"${soon}></template>${indexHtml.slice(at)}`;
}
