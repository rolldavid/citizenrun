import { parseSafeUrl, SOURCE_URL_MAX } from '@citizenrun/shared';
import Constants from 'expo-constants';
import { z } from 'zod';

export type AppEnv = Readonly<{
  /** EXPO_PUBLIC_APP_STORE_URL: the iOS store listing; null while unset (OI-store-records). */
  appStoreUrl: string | null;
  /** EXPO_PUBLIC_PLAY_STORE_URL: the Android store listing; null while unset (OI-store-records). */
  playStoreUrl: string | null;
  /** EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID; null while unset (OI-google-oauth). */
  googleIosClientId: string | null;
  /** EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID; null while unset (OI-google-oauth). */
  googleWebClientId: string | null;
  /** EXPO_PUBLIC_APPLE_SERVICES_ID; null while unset (OI-apple-identifiers). */
  appleServicesId: string | null;
}>;

export type SignInIds = {
  googleIosClientId: string | null;
  googleWebClientId: string | null;
  appleServicesId: string | null;
};

function signInId(value: string | undefined): string | null {
  const text = value?.trim() ?? '';
  return text === '' ? null : text;
}

/** The three sign-in ids; an empty or blank value reads as unset (null). */
export function readSignInIds(source: {
  EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID: string | undefined;
  EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: string | undefined;
  EXPO_PUBLIC_APPLE_SERVICES_ID: string | undefined;
}): SignInIds {
  return {
    googleIosClientId: signInId(source.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID),
    googleWebClientId: signInId(source.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID),
    appleServicesId: signInId(source.EXPO_PUBLIC_APPLE_SERVICES_ID),
  };
}

const RawAppEnvSchema = z.object({
  EXPO_PUBLIC_APP_STORE_URL: z.string().optional(),
  EXPO_PUBLIC_PLAY_STORE_URL: z.string().optional(),
});

function storeUrl(value: string | undefined): string | null {
  const text = value?.trim() ?? '';
  if (text === '') {
    return null;
  }
  return parseSafeUrl(text, SOURCE_URL_MAX)?.url ?? null;
}

/** Pure: parses the raw values. Empty, unset or not a safe https link reads as null. */
export function parseAppEnv(
  source: Readonly<Record<string, string | undefined>>,
): Omit<AppEnv, keyof SignInIds> {
  const parsed = RawAppEnvSchema.safeParse(source);
  if (!parsed.success) {
    return { appStoreUrl: null, playStoreUrl: null };
  }
  return {
    appStoreUrl: storeUrl(parsed.data.EXPO_PUBLIC_APP_STORE_URL),
    playStoreUrl: storeUrl(parsed.data.EXPO_PUBLIC_PLAY_STORE_URL),
  };
}

const WS_ORIGIN_PATTERN = /^wss?:\/\/[^/?#\s]+$/;

/** Trimmed, one trailing `/` dropped; empty, unset or anything but a scheme, host and optional port reads as null. */
export function readWsOrigin(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  const text = trimmed.endsWith('/') ? trimmed.slice(0, -1) : trimmed;
  return WS_ORIGIN_PATTERN.test(text) ? text : null;
}

let cached: AppEnv | null = null;

/** The values Metro inlined into this bundle, parsed once on the first call. */
export function getAppEnv(): AppEnv {
  // Each value is a literal member access: Metro inlines no other form.
  cached ??= {
    ...parseAppEnv({
      EXPO_PUBLIC_APP_STORE_URL: process.env.EXPO_PUBLIC_APP_STORE_URL,
      EXPO_PUBLIC_PLAY_STORE_URL: process.env.EXPO_PUBLIC_PLAY_STORE_URL,
    }),
    ...readSignInIds({
      EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID,
      EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
      EXPO_PUBLIC_APPLE_SERVICES_ID: process.env.EXPO_PUBLIC_APPLE_SERVICES_ID,
    }),
  };
  return cached;
}

/** EXPO_PUBLIC_WS_ORIGIN: the web app's socket origin, set in development only; null while unset or malformed. */
export const wsOrigin: string | null = readWsOrigin(process.env.EXPO_PUBLIC_WS_ORIGIN);

/** The build's own variant and the variant whose API it calls (extra.variant, extra.apiVariant; D-455). */
export type BuildVariants = { variant: string; apiVariant: string | null };

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null;
}

/** Reads app.config.ts's extra: no variant reads 'development'; an apiVariant that is not a non-empty string reads null. */
export function readBuildVariants(extra: unknown): BuildVariants {
  const fields = isRecord(extra) ? extra : {};
  const variant = fields['variant'];
  const apiVariant = fields['apiVariant'];
  return {
    variant: typeof variant === 'string' && variant !== '' ? variant : 'development',
    apiVariant: typeof apiVariant === 'string' && apiVariant !== '' ? apiVariant : null,
  };
}

/** This build's variants, read once from the app config. */
export const buildVariants: BuildVariants = readBuildVariants(Constants.expoConfig?.extra);

/** D-455: a build that calls another variant's API offers no Apple sign-in. */
export function hidesAppleSignIn(v: BuildVariants): boolean {
  return v.apiVariant !== null && v.apiVariant !== v.variant;
}
