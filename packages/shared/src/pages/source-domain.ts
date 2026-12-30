/** The host of an https link without a leading "www.", not shortened; null otherwise. */
export function sourceDomain(sourceUrl: string | null): string | null {
  if (sourceUrl === null) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(sourceUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.hostname === '') {
    return null;
  }
  return url.hostname.replace(/^www\./u, '');
}
