// PIPE-text-extract step 1: the main text of an HTML page, the exact text grounding reads (D-285).
import { load } from 'cheerio';
import { streamlineCards, streamlineSpecialDistrictCards } from './streamline.ts';

// Form controls are removed, not forms: ASP.NET pages wrap the whole body in one `<form>`, so
// removing the form would remove the page. Top-level `<header>` page chrome is stripped below,
// while `<header>` elements inside `<article>` cards are preserved so card titles remain intact.
const REMOVED =
  'script, style, noscript, template, svg, iframe, nav, footer, aside, input, select, textarea, button, option, [role=navigation], [aria-hidden="true"]';
const BLOCKS: ReadonlySet<string> = new Set([
  'p',
  'div',
  'li',
  'tr',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'br',
  'header',
  'section',
  'table',
  'dd',
  'dt',
]);
const CELLS: ReadonlySet<string> = new Set(['td', 'th']);
const HTML_SPACE = /[\t\n\f\r ]+/g;

/** The parts of a parsed node this walk reads. */
type DomNode = {
  readonly type: string;
  readonly data?: string;
  readonly name?: string;
  readonly children?: readonly DomNode[];
};

function isElement(
  node: DomNode,
): node is DomNode & { name: string; children: readonly DomNode[] } {
  return (
    (node.type === 'tag' || node.type === 'script' || node.type === 'style') &&
    node.name !== undefined
  );
}

function write(node: DomNode, out: string[]): void {
  if (node.type === 'text') {
    out.push((node.data ?? '').replace(HTML_SPACE, ' '));
    return;
  }
  if (!isElement(node)) {
    return;
  }
  const name = node.name.toLowerCase();
  if (name === 'br') {
    out.push('\n');
    return;
  }
  if (name === 'tr') {
    const cells = node.children.filter(
      (child) => isElement(child) && CELLS.has(child.name.toLowerCase()),
    );
    if (cells.length > 0) {
      const texts = cells.map((cell) => {
        const inner: string[] = [];
        write(cell, inner);
        return inner.join('').replace(/\s+/g, ' ').trim();
      });
      out.push(texts.join(' | '), '\n');
      return;
    }
  }
  for (const child of node.children) {
    write(child, out);
  }
  if (BLOCKS.has(name)) {
    out.push('\n');
  }
}

/** The text under one root: block and row breaks, spaces collapsed within a line, no empty lines, NFC. */
function textOf(root: DomNode): string {
  const out: string[] = [];
  write(root, out);
  return out
    .join('')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line !== '')
    .join('\n')
    .normalize('NFC');
}

/**
 * The page's main text: navigation, scripts and form controls removed, then read from `main`; else
 * from `[role=main]` or a lone `article`, the one holding more text when there are both; else from
 * `body`. Several `article` elements are cards in a listing, none of them the page, so they never
 * stand for it. A newline follows each block element, a row's cells are joined by ` | `, runs of
 * spaces collapse within a line, empty lines are dropped, and the text is NFC.
 */
export function extractHtmlText(html: string): string {
  const $ = load(html);
  if (
    html.includes('teaser') &&
    (html.includes('Position:') ||
      html.includes('Title:') ||
      html.includes('Office:') ||
      html.includes('Division:') ||
      html.includes('Seat:'))
  ) {
    const metro = html.includes('Term:') ? streamlineCards($)?.cards : undefined;
    const cards =
      metro !== undefined && metro.length > 0 ? metro : streamlineSpecialDistrictCards($)?.cards;
    for (const { header } of cards ?? []) {
      header.before(header.children('h3'));
    }
  }
  if (html.includes('ss-im-link') || html.includes('ss-lightbox-link')) {
    $('button.ss-im-link, button.ss-lightbox-link').each((_, el) => {
      const node = $(el);
      if (node.find('.ss-icon-title, .ss-icon-text').length > 0) {
        node.replaceWith(`<div>${node.html() ?? ''}</div>`);
      }
    });
  }
  $(REMOVED).remove();
  $('header')
    .filter((_, element) => {
      const el = $(element);
      if (el.is('[hidden]') || el.closest('[hidden]').length > 0) return true;
      return el.closest('article[class]').length === 0;
    })
    .remove();
  const mainEl = $('main').first();
  const main = mainEl.get(0);
  if (main !== undefined) {
    const mainText = textOf(main);
    const hasHeadingOnly =
      mainText.length <= 120 &&
      mainEl.find('h1,h2,h3,h4,h5,h6').length > 0 &&
      mainEl.find('p,table,ul,ol,dl,article,section').length === 0;
    if (hasHeadingOnly) {
      const body = $('body').first().get(0);
      if (body !== undefined) {
        const bodyText = textOf(body);
        if (bodyText.length > mainText.length + 120) {
          return bodyText;
        }
      }
    }
    return mainText;
  }
  const region = $('[role=main]').first().get(0);
  const articles = $('article');
  const article = articles.length === 1 ? articles.get(0) : undefined;
  // A page can mark a widget as its main region (a chat panel) and keep its text in an article.
  const regionText = region === undefined ? null : textOf(region);
  const articleText = article === undefined ? null : textOf(article);
  if (regionText !== null && (articleText === null || regionText.length >= articleText.length)) {
    return regionText;
  }
  if (articleText !== null) {
    return articleText;
  }
  const body = $('body').first().get(0);
  return body === undefined ? '' : textOf(body);
}
