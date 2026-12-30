/**
 * CARD-template-version: the version of the share and preview templates, the first segment of a
 * stored image's file name. Raise it by one in the same change as anything that alters a rendered
 * share image or preview: a template, a region, `canvas.ts`, a font file, `font-metrics.json`, the
 * fold table, an illustration, an issue icon, the mark, the wordmark, or a `cards` catalog string.
 * The test `preview version lock` refuses a changed share or preview golden without a raise.
 */
export const PREVIEW_TEMPLATE_VERSION = 14;
