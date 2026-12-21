/** SPDX ids of photos a preview or share image may embed (D-089, D-494). */
export const PREVIEW_SAFE_LICENSES = ['CC0-1.0', 'LicenseRef-PD', 'LicenseRef-PD-USGov'] as const;

const SAFE: ReadonlySet<string> = new Set(PREVIEW_SAFE_LICENSES);

/** Whether a photo under `license` may be embedded in a preview or share image; false for null. */
export function isPreviewSafeLicense(license: string | null): boolean {
  return license !== null && SAFE.has(license);
}
