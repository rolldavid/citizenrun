import { BRAND, EMAIL_STYLES, emailLockup } from '@citizenrun/shared';
import { escapeHtml } from './escape.ts';

/** One footer line: plain text, or a link when `url` is set. */
export type FooterLine = { text: string; url: string | null };

/**
 * What one worker email holds: its title, a heading, its paragraphs, the footer line (null leaves
 * out the rule and the footer) and the page language (default 'en'). The optional `button` follows
 * the paragraphs; `footerLines`, when given, replace `footer` with one footer paragraph per line.
 */
export type LayoutInput = {
  title: string;
  heading: string;
  paragraphs: readonly string[];
  footer: string | null;
  lang?: string;
  button?: { label: string; url: string };
  /** A code to type in, before the paragraphs: alone and large on the page, in a sentence in plain text. */
  code?: { shown: string; said: string };
  footerLines?: readonly FooterLine[];
};

// The value is escaped too: a font stack quotes family names ("Segoe UI"), which would otherwise
// end the attribute. The decoded value is the EMAIL_STYLES member itself.
function style(name: keyof typeof EMAIL_STYLES): string {
  return `style="${escapeHtml(EMAIL_STYLES[name])}"`;
}

function link(url: string, name: keyof typeof EMAIL_STYLES, text: string): string {
  return `<a href="${escapeHtml(url)}" ${style(name)}>${escapeHtml(text)}</a>`;
}

function footerHtml(input: LayoutInput): string {
  if (input.footerLines !== undefined) {
    const lines = input.footerLines
      .map(
        (line) =>
          `<p ${style('footer')}>${
            line.url === null ? escapeHtml(line.text) : link(line.url, 'link', line.text)
          }</p>`,
      )
      .join('');
    return `<hr ${style('rule')}>${lines}`;
  }
  return input.footer === null
    ? ''
    : `<hr ${style('rule')}><p ${style('footer')}>${escapeHtml(input.footer)}</p>`;
}

/**
 * The worker's one HTML email layout, under the lockup: every style an inline EMAIL_STYLES value and
 * every text and URL escaped once here. At most one link button and the footer's links; no image,
 * remote content or tracking.
 */
export function renderLayout(input: LayoutInput): string {
  const paragraphs = input.paragraphs
    .map((text) => `<p ${style('paragraph')}>${escapeHtml(text)}</p>`)
    .join('');
  const code =
    input.code === undefined ? '' : `<p ${style('code')}>${escapeHtml(input.code.shown)}</p>`;
  const button =
    input.button === undefined
      ? ''
      : `<p ${style('paragraph')}>${link(input.button.url, 'button', input.button.label)}</p>`;
  return (
    `<!doctype html><html lang="${escapeHtml(input.lang ?? 'en')}"><head><meta charset="utf-8">` +
    `<title>${escapeHtml(input.title)}</title></head>` +
    `<body ${style('body')}><div ${style('container')}>` +
    emailLockup(escapeHtml(BRAND.displayName)) +
    `<h1 ${style('heading')}>${escapeHtml(input.heading)}</h1>` +
    code +
    paragraphs +
    button +
    footerHtml(input) +
    '</div></body></html>'
  );
}

/**
 * The plain-text body of the same email: the heading, then each paragraph, the button and each
 * footer line, separated by blank lines. A button or a link line is its text on one line and its
 * URL on the next, so no sentence is joined to a URL.
 */
export function renderLayoutText(input: LayoutInput): string {
  const said = input.code === undefined ? [] : [input.code.said];
  const blocks = [input.heading, ...said, ...input.paragraphs];
  if (input.button !== undefined) {
    blocks.push(`${input.button.label}\n${input.button.url}`);
  }
  if (input.footerLines !== undefined) {
    for (const line of input.footerLines) {
      blocks.push(line.url === null ? line.text : `${line.text}\n${line.url}`);
    }
  } else if (input.footer !== null) {
    blocks.push(input.footer);
  }
  return `${blocks.join('\n\n')}\n`;
}
