import { EMAIL_STYLES, createI18n, emailLockup } from '@citizenrun/shared';
import { escapeHtml } from '../../web/escape.ts';

// One instance per process, made on the first render: importing this file creates nothing.
let i18n: ReturnType<typeof createI18n> | null = null;

/** The translate function of an email in the reader's `locale`. */
export function translatorFor(locale: string): ReturnType<typeof createI18n>['t'] {
  i18n ??= createI18n({ lng: 'en' });
  return i18n.getFixedT(locale);
}

// The value is escaped too: a font stack quotes family names, which would otherwise end the
// attribute. The decoded value is the EMAIL_STYLES member itself.
function style(name: keyof typeof EMAIL_STYLES): string {
  return `style="${escapeHtml(EMAIL_STYLES[name])}"`;
}

/** One paragraph of an email the API sends. */
export type EmailBlock = { style: 'code' | 'paragraph' | 'footer'; text: string };

/**
 * The HTML of an email the API sends itself: the subject as the heading, under the lockup, then the
 * blocks, with inline EMAIL_STYLES values only and every text escaped once. A rule stands before the
 * footer. No link and no image.
 */
export function emailPage(input: {
  locale: string;
  appName: string;
  subject: string;
  blocks: readonly EmailBlock[];
}): string {
  const blocks = input.blocks
    .map(
      (block) =>
        (block.style === 'footer' ? `<hr ${style('rule')}>` : '') +
        `<p ${style(block.style)}>${escapeHtml(block.text)}</p>`,
    )
    .join('');
  return (
    `<!doctype html><html lang="${escapeHtml(input.locale)}"><head><meta charset="utf-8">` +
    `<title>${escapeHtml(input.subject)}</title></head>` +
    `<body ${style('body')}><div ${style('container')}>` +
    emailLockup(escapeHtml(input.appName)) +
    `<h1 ${style('heading')}>${escapeHtml(input.subject)}</h1>` +
    blocks +
    '</div></body></html>'
  );
}
