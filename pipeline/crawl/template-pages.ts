// The template pages the daily crawl watches (PIPE-page-selection, PIPE-templates; D-945 item 2):
// every `source_url` a state's template cites and each of its `calendar_pages`, read from
// `data/templates/`, so a change to one re-grounds the values read from it. The inventory places
// each page on the site that serves it (`placeTemplatePages`).
import { SafeUrlSchema } from '@citizenrun/shared';
import { citedNodes } from '../templates/cited.ts';
import {
  TemplateMergeError,
  defaultTemplatesDir,
  listTemplateFiles,
  readTemplateFile,
} from '../templates/load.ts';
import { StateTemplateSchema } from '../templates/schema.ts';
import { DataFileError, parseYaml } from '../lib/yaml.ts';
import type { WatchedPageKind } from './change-events.ts';

/** One template page: the URL exactly as the template cites it, and its page kind. */
export type TemplatePage = { readonly url: string; readonly page_kind: WatchedPageKind };

/** A citation that names a statute, a code, a constitution or a charter section. */
const STATUTE_CITATION =
  /§|\bconst(?:itution)?\b|\bstat(?:utes?)?\b|\bcode\b|\bG\.\s?S\.|\bRCW\b|\bart(?:icle)?\.?\s|\bsec(?:tion)?\.?\s|\bch(?:apter)?\.?\s|\bcharter\b|\btitle\s\d/i;

function byString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The template's pages in URL order: each calendar page as `calendar`; each cited `source_url` as
 * `statute` when one of its citations names a statute or charter section, else `notice`. A URL
 * that is not a safe https URL is left out.
 */
export function pagesOfTemplate(template: unknown): TemplatePage[] {
  const parsed = StateTemplateSchema.safeParse(template);
  if (!parsed.success) return [];
  const kinds = new Map<string, WatchedPageKind>();
  for (const page of parsed.data.calendar_pages) {
    kinds.set(page.url, 'calendar');
  }
  for (const { node } of citedNodes(parsed.data)) {
    const kind: WatchedPageKind = STATUTE_CITATION.test(node.citation) ? 'statute' : 'notice';
    const seen = kinds.get(node.source_url);
    if (seen === undefined || (seen === 'notice' && kind === 'statute')) {
      kinds.set(node.source_url, kind);
    }
  }
  return [...kinds]
    .filter(([url]) => SafeUrlSchema.safeParse(url).success)
    .map(([url, page_kind]) => ({ url, page_kind }))
    .sort((a, b) => byString(a.url, b.url));
}

/** Per state code, its template's pages; a state whose template does not read is left out. */
export async function loadTemplatePages(
  dir: string = defaultTemplatesDir(),
): Promise<Map<string, TemplatePage[]>> {
  const out = new Map<string, TemplatePage[]>();
  for (const file of await listTemplateFiles(dir)) {
    let parsed: unknown;
    try {
      parsed = parseYaml(await readTemplateFile(file.path), 'template');
    } catch (error) {
      if (error instanceof DataFileError || error instanceof TemplateMergeError) continue;
      throw error;
    }
    const pages = pagesOfTemplate(parsed);
    if (pages.length > 0) out.set(file.state, pages);
  }
  return out;
}
