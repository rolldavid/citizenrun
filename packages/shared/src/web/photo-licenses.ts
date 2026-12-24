// L-photo-license (D-089, D-1110): a share-alike photo is shown whole on the person's own page, with
// its credit and licence, and nowhere else.

/** A licence as a page words and links it. */
export type PhotoLicense = { id: string; name: string; url: string };

const SEPARATORS = /[^a-z0-9.]+/g;
const CC_SHARE_ALIKE = /^cc-by-(nc-)?sa-(\d\.\d)(?:-([a-z]{2,4}))?$/;
const CREATIVE_COMMONS = 'https://creativecommons.org/licenses/';

/** The id in one spelling: lower case, one hyphen between its parts. */
function normalized(license: string): string {
  return license.trim().toLowerCase().replace(SEPARATORS, '-');
}

/**
 * Whether a photo under `license` may be shown on the person's own page only: every share-alike
 * licence, however its id is spelled. A crop, a card and a preview are adaptations, which a
 * share-alike licence binds. False for null, which is an owner's own upload.
 */
export function isProfileOnlyLicense(license: string | null): boolean {
  if (license === null) {
    return false;
  }
  const id = normalized(license);
  return (
    id.split('-').includes('sa') ||
    id.includes('sharealike') ||
    id.includes('share-alike') ||
    id.startsWith('gfdl')
  );
}

/**
 * The name and address of a Creative Commons share-alike licence, a national or intergovernmental
 * version included; null for any other id. A licence that cannot be named and linked cannot be
 * credited, so its photo is not shown.
 */
export function shareAlikeLicense(license: string | null): PhotoLicense | null {
  const match = license === null ? null : CC_SHARE_ALIKE.exec(normalized(license));
  if (license === null || match === null) {
    return null;
  }
  const [, nonCommercial, version = '', port] = match;
  const kind = nonCommercial === undefined ? 'by-sa' : 'by-nc-sa';
  return {
    id: license,
    name: `CC ${kind.toUpperCase()} ${version}${port === undefined ? '' : ` ${port.toUpperCase()}`}`,
    url: `${CREATIVE_COMMONS}${kind}/${version}/${port === undefined ? '' : `${port}/`}`,
  };
}
