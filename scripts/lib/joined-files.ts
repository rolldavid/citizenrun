import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// The joined files of the web export: what writes them and what weighs them read them the same way.

/** Where the joined files are, beside the chunks: their names are hashed like the chunks' (E-WEB-04). */
export const JOINED_DIR = '_expo/static/js/first/';
/** Says which page gets which file; the API reads it with the export. */
export const JOINED_LIST = `${JOINED_DIR}pages.json`;

/** One row of the list: the addresses, the joined file of their page and the chunks to ask for early. */
export type JoinedPage = {
  paths: readonly string[];
  /** The page's route file under `apps/mobile/app/`, without its extension. */
  route: string;
  query?: readonly string[];
  script: string;
  preload?: readonly string[];
};

/** The line a joined file reports one chunk by: the chunk's own address. */
export function completionOf(address: string): string {
  return (
    '(globalThis.__expo_chunk_completion__||(globalThis.__expo_chunk_completion__=new Set()))' +
    `.add(new URL(${JSON.stringify(address)},document.baseURI).href);`
  );
}

const REPORTED = /\.add\(new URL\(("[^"\n]+"),document\.baseURI\)\.href\);$/gm;

/** The addresses of the chunks a joined file holds, as it reports them itself. */
export function chunksHeldBy(text: string): string[] {
  return [...text.matchAll(REPORTED)].map((match) => String(JSON.parse(match[1] ?? '""')));
}

/** The rows of the export's list; null without one. */
export function readJoinedList(distDir: string): JoinedPage[] | null {
  const path = join(distDir, JOINED_LIST);
  if (!existsSync(path)) {
    return null;
  }
  return (JSON.parse(readFileSync(path, 'utf8')) as { pages: JoinedPage[] }).pages;
}
