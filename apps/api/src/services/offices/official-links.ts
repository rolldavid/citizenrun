import { parseSafeUrl, sendableAddress, SOURCE_URL_MAX } from '@citizenrun/shared';

// D-1110, D-1017: the official pages of an office's governing body. The body page is linked for every
// office; the contact page never for a judge or a prosecutor (mayLinkContact).

/** A stored official link as the page may offer it: a safe link that has its proof and holds no personal data; else null. */
export function provenLink(url: string | null, proof: object | undefined): string | null {
  return url === null || proof === undefined
    ? null
    : sendableAddress(parseSafeUrl(url, SOURCE_URL_MAX)?.url ?? null);
}
