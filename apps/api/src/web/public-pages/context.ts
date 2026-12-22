// What every public page reads besides its entity: the English translator whose default `appName`
// is the variant's display name, that name, the origin and the App Store id.
import { appStoreIdFrom, brandVariant, createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import type { ApiEnv } from '../../env.ts';

/** The page context of one environment. */
export type PageContext = {
  t: TFunction;
  appName: string;
  /** The origin of `PUBLIC_URL`, with no trailing slash. */
  origin: string;
  appStoreId: string | null;
};

// One English translator per display name: importing this file creates nothing.
const translators = new Map<string, TFunction>();

/** The English translator whose default `appName` is the given display name. */
export function pageTranslator(appName: string): TFunction {
  let t = translators.get(appName);
  if (t === undefined) {
    // The page writers take a plain translate function over the catalogs' keys.
    const loose = createI18n({ lng: 'en', appName }).getFixedT('en') as unknown as TFunction;
    t = (key, vars) => loose(key, vars);
    translators.set(appName, t);
  }
  return t;
}

/** The page context of an environment: the variant's display name, PUBLIC_URL's origin, the store id. */
export function pageContextOf(
  env: Pick<ApiEnv, 'variant' | 'PUBLIC_URL' | 'APP_STORE_URL'>,
): PageContext {
  const appName = brandVariant(env.variant).displayName;
  return {
    t: pageTranslator(appName),
    appName,
    origin: new URL(env.PUBLIC_URL).origin,
    appStoreId: appStoreIdFrom(env.APP_STORE_URL),
  };
}

const UPPER_CASE = /[A-Z]/;

/** Whether a path segment holds an upper-case letter, which the pages answer with a 301. */
export function hasUpperCase(segment: string): boolean {
  return UPPER_CASE.test(segment);
}
