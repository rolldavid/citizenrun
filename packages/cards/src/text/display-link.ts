// CARD-share-image (D-516): the link a shared image prints, with the product's name in its own
// casing. A host name is not case-sensitive, so the link still resolves.

/** The two forms of the product's name a link needs: as people read it, and as a host spells it. */
export type BrandNames = { displayName: string; slug: string };

/** The host with the first case-insensitive occurrence of brand.slug replaced by brand.displayName; the host unchanged when it holds none. */
export function casedHost(host: string, brand: BrandNames): string {
  if (brand.slug === '') {
    return host;
  }
  const at = host.toLowerCase().indexOf(brand.slug.toLowerCase());
  return at === -1
    ? host
    : host.slice(0, at) + brand.displayName + host.slice(at + brand.slug.length);
}

/** casedHost(host) followed by path, as printed on a shared image. */
export function displayLink(host: string, path: string, brand: BrandNames): string {
  return casedHost(host, brand) + path;
}
