import { BRAND, brandVariant, siteOrigin } from '@citizenrun/shared';
import type { BrandVariantName } from '@citizenrun/shared';
import Constants from 'expo-constants';

import { session } from '@/platform/session';

const SUPPORT_PATH = '/support';

function isVariantName(value: unknown): value is BrandVariantName {
  return typeof value === 'string' && Object.hasOwn(BRAND.variants, value);
}

/**
 * The correction form's address: the site's origin while the build's variant has a host, else the
 * API's origin, else the bare path, as the links to the other public pages are built.
 */
export function supportHref(): string {
  const variant: unknown = Constants.expoConfig?.extra?.variant;
  if (isVariantName(variant) && brandVariant(variant).host !== null) {
    return `${siteOrigin(variant)}${SUPPORT_PATH}`;
  }
  try {
    return `${session.apiOrigin}${SUPPORT_PATH}`;
  } catch {
    return SUPPORT_PATH;
  }
}
