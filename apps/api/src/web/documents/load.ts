// Reads, checks and renders the document pages once, before the server listens (L-legal-docs).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LEGAL_VERSIONS, formatDate } from '@citizenrun/shared';
import type { BrandContacts, Logger, createI18n } from '@citizenrun/shared';
import type { ApiEnv } from '../../env.ts';
import { DEFAULT_PREVIEW_PATH, defaultPreviewDataHash } from '../og-hash.ts';
import { pendingContactKeys, placeholderValues } from './contacts.ts';
import { buildDocumentPage } from './page.ts';
import type { DocumentChrome } from './page.ts';
import { DocumentError, renderDocument } from './render.ts';
import type { RenderedDocument } from './render.ts';

/** The nine document pages in the footer's order (D-354); the three policies carry their version key. */
export const LEGAL_PAGES = [
  { id: 'privacy', path: '/privacy', file: 'privacy.md', versionKey: 'privacy_policy' },
  { id: 'terms', path: '/terms', file: 'terms.md', versionKey: 'terms' },
  {
    id: 'content-policy',
    path: '/content-policy',
    file: 'content-policy.md',
    versionKey: 'content_policy',
  },
  { id: 'child-safety', path: '/child-safety', file: 'child-safety.md' },
  { id: 'delete-account', path: '/delete-account', file: 'delete-account.md' },
  { id: 'dmca', path: '/dmca', file: 'dmca.md' },
  { id: 'support', path: '/support', file: 'support.md' },
  {
    id: 'report-intimate-image',
    path: '/report-intimate-image',
    file: 'report-intimate-image.md',
  },
  { id: 'credits', path: '/credits', file: 'credits.md' },
] as const;

export type LegalPageId = (typeof LEGAL_PAGES)[number]['id'];
/** The two pages a public form follows (L-public-forms). */
export type FormPageId = Extract<LegalPageId, 'support' | 'report-intimate-image'>;
/** The rendered document pages. */
export type LegalDocumentPages = {
  /** The complete HTML of each page; a form page's without its form. */
  readonly html: Readonly<Record<LegalPageId, string>>;
  /** A form page with `afterArticle` (already-escaped HTML) written after its document. */
  readonly withForm: (id: FormPageId, afterArticle: string) => string;
  /** The support email the pages publish, or null while it is unset (the form ceiling's address). */
  readonly supportEmail: string | null;
};
/** An English translator, as `createI18n().getFixedT('en')` returns it. */
export type TFunction = ReturnType<typeof createI18n>['t'];
export type AppEnv = ApiEnv['APP_ENV'];

const LOCALE_FOLDER = 'en';

function readDocument(dir: string, file: string): string {
  try {
    return readFileSync(join(dir, LOCALE_FOLDER, file), 'utf8');
  } catch {
    throw new DocumentError('front_matter', `${file} missing`, file);
  }
}

// One file rendered; a rule it breaks is reported with the file's name.
function renderFile(
  src: string,
  file: string,
  input: Parameters<typeof renderDocument>[1],
): RenderedDocument {
  try {
    return renderDocument(src, input);
  } catch (error) {
    if (error instanceof DocumentError) {
      throw new DocumentError(error.reason, error.detail, file);
    }
    throw error;
  }
}

// The footer of every page, in the order of L-legal-docs, each label a literal catalog call.
function footerOf(t: TFunction): DocumentChrome['footer'] {
  return [
    { href: '/privacy', label: t('common:legalPages.footerPrivacy') },
    { href: '/terms', label: t('common:legalPages.footerTerms') },
    { href: '/content-policy', label: t('common:legalPages.footerContentPolicy') },
    { href: '/child-safety', label: t('common:legalPages.footerChildSafety') },
    { href: '/delete-account', label: t('common:legalPages.footerDeleteAccount') },
    { href: '/dmca', label: t('common:legalPages.footerDmca') },
    { href: '/support', label: t('common:legalPages.footerSupport') },
    { href: '/report-intimate-image', label: t('common:legalPages.footerReportIntimateImage') },
    { href: '/credits', label: t('common:legalPages.footerCredits') },
  ];
}

type RenderedPage = { doc: RenderedDocument; chrome: DocumentChrome };

/**
 * Reads, checks and renders the nine pages; synchronous. Throws DocumentError naming the file when
 * a file is missing, breaks a rule of the subset, or, for a page that names a version key, carries
 * a version other than its LEGAL_VERSIONS value.
 */
export function loadLegalDocuments(input: {
  dir: string;
  appName: string;
  publicUrl: string;
  contacts: BrandContacts;
  t: TFunction;
}): LegalDocumentPages {
  const { t } = input;
  const values = placeholderValues(input);
  const pendingText = t('common:legalPages.contactPending');
  const footer = footerOf(t);
  // The same hash the image route sends as the default preview's ETag, so the URL may be cached for ever.
  const previewImage = {
    url: `${input.publicUrl}${DEFAULT_PREVIEW_PATH}?v=${defaultPreviewDataHash(input.publicUrl, 'en')}`,
    alt: t('cards:preview.defaultTitle'),
  };
  const rendered = new Map<LegalPageId, RenderedPage>();
  for (const page of LEGAL_PAGES) {
    const doc = renderFile(readDocument(input.dir, page.file), page.file, { values, pendingText });
    if ('versionKey' in page && doc.version !== LEGAL_VERSIONS[page.versionKey]) {
      throw new DocumentError('front_matter', 'the version differs from LEGAL_VERSIONS', page.file);
    }
    rendered.set(page.id, {
      doc,
      chrome: {
        appName: input.appName,
        publicUrl: input.publicUrl,
        path: page.path,
        documentTitle: t('common:legalPages.documentTitle', {
          title: doc.title,
          appName: input.appName,
        }),
        effectiveDate: t('common:legalPages.effectiveDate', {
          date: formatDate(doc.version, 'en', 'long'),
        }),
        footer,
        previewImage,
      },
    });
  }
  const pageOf = (id: LegalPageId): RenderedPage => {
    const page = rendered.get(id);
    if (page === undefined) {
      throw new Error('A document page was not rendered.');
    }
    return page;
  };
  const html = Object.fromEntries(
    LEGAL_PAGES.map((page) => {
      const { doc, chrome } = pageOf(page.id);
      return [page.id, buildDocumentPage(doc, chrome)];
    }),
  ) as Record<LegalPageId, string>; // one entry per id of LEGAL_PAGES, built just above
  return {
    html,
    withForm: (id, afterArticle) => {
      const { doc, chrome } = pageOf(id);
      return buildDocumentPage(doc, { ...chrome, afterArticle });
    },
    supportEmail: input.contacts.supportEmail,
  };
}

/**
 * The start-up step: loadLegalDocuments, then on staging and production one `warn` line
 * `contacts_pending` naming the null contact keys, never a value. It never refuses to start over a
 * contact (D-416).
 */
export function prepareLegalDocuments(
  input: Parameters<typeof loadLegalDocuments>[0] & { appEnv: AppEnv; logger: Logger },
): LegalDocumentPages {
  const pages = loadLegalDocuments(input);
  if (input.appEnv === 'staging' || input.appEnv === 'production') {
    const keys = pendingContactKeys(input.contacts);
    if (keys.length > 0) {
      input.logger.warn('contacts_pending', { keys });
    }
  }
  return pages;
}
