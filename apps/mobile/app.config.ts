import type { ExpoConfig } from 'expo/config';

// Expo's config loader does not transpile imported TypeScript, so this file imports no workspace
// code: the brand data and the permission texts are read as JSON inside the default export.

type VariantName = 'development' | 'staging' | 'production';

type BrandVariantJson = {
  displayName: string;
  scheme: string;
  iosBundleId: string;
  androidPackage: string;
  host: string | null;
  adminHost: string | null;
  appleServicesId: string | null;
};

/** The shape of brand.json. */
export type BrandJson = {
  displayName: string;
  slug: string;
  domain: string | null;
  expo: { owner: string | null; projectId: string | null };
  github: { repository: string };
  contacts: {
    supportEmail: string | null;
    postalAddress: string | null;
    dmcaAgent: {
      name: string | null;
      address: string | null;
      phone: string | null;
      email: string | null;
    };
    childSafetyContact: { name: string | null; email: string | null };
  };
  variants: Record<VariantName, BrandVariantJson>;
};

export type BuildInput = {
  variant: VariantName;
  brand: BrandJson;
  strings: { ios: Readonly<Record<string, string>> };
  env: {
    EXPO_PUBLIC_API_ORIGIN?: string;
    API_VARIANT?: string;
    /** Set by the build service in every build it runs. */
    EAS_BUILD?: string;
    /** `1` switches the private chats on, in an app built with their encryption. Never in production. */
    PHONE_CHATS?: string;
    /** `development` while the development server reads this file. */
    NODE_ENV?: string;
    GOOGLE_SERVICES_JSON?: string;
    EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID?: string;
  };
};

const VARIANTS: readonly VariantName[] = ['development', 'staging', 'production'];

// The four bundled faces, by their FONT_FILES names (D-271, D-293).
const FONT_NAMES = [
  'PlusJakartaSans-Regular',
  'PlusJakartaSans-SemiBold',
  'PlusJakartaSans-Bold',
  'PlusJakartaSans-ExtraBold',
] as const;

// The faces a person may set a slide in, by their SLIDE_FONT_FILES names (D-1084).
const SLIDE_FONT_NAMES = [
  'InstrumentSerif-Regular',
  'Anton-Regular',
  'ZillaSlab-Bold',
  'SpaceMono-Bold',
  'CaveatBrush-Regular',
] as const;

// The link paths a variant's host opens in the app (D-166).
const LINK_PATH_PREFIXES = [
  '/explore',
  '/office/',
  '/c/',
  '/u/',
  '/p/',
  '/campaigns',
  '/chats',
  // The chats' addresses before D-1175, which the app still opens.
  '/messages',
  '/settings',
  '/activity',
  '/committees/',
  '/measures/',
  '/how-we-count',
  '/corrections',
] as const;

type PrivacyManifests = NonNullable<NonNullable<ExpoConfig['ios']>['privacyManifests']>;

// Privacy manifest: nothing is used for tracking; the collected types are the store privacy
// label's (D-355); the required-reason entries cover every native dependency (CTL-80).
const PRIVACY_MANIFESTS: PrivacyManifests = {
  NSPrivacyTracking: false,
  NSPrivacyTrackingDomains: [],
  NSPrivacyCollectedDataTypes: [
    {
      NSPrivacyCollectedDataType: 'NSPrivacyCollectedDataTypeEmailAddress',
      NSPrivacyCollectedDataTypeLinked: true,
      NSPrivacyCollectedDataTypeTracking: false,
      NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
    },
    {
      NSPrivacyCollectedDataType: 'NSPrivacyCollectedDataTypePhotosorVideos',
      NSPrivacyCollectedDataTypeLinked: true,
      NSPrivacyCollectedDataTypeTracking: false,
      NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
    },
    {
      NSPrivacyCollectedDataType: 'NSPrivacyCollectedDataTypeEmailsOrTextMessages',
      NSPrivacyCollectedDataTypeLinked: true,
      NSPrivacyCollectedDataTypeTracking: false,
      NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
    },
    {
      NSPrivacyCollectedDataType: 'NSPrivacyCollectedDataTypeOtherUserContent',
      NSPrivacyCollectedDataTypeLinked: true,
      NSPrivacyCollectedDataTypeTracking: false,
      NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
    },
    {
      NSPrivacyCollectedDataType: 'NSPrivacyCollectedDataTypeUserID',
      NSPrivacyCollectedDataTypeLinked: true,
      NSPrivacyCollectedDataTypeTracking: false,
      NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
    },
    {
      NSPrivacyCollectedDataType: 'NSPrivacyCollectedDataTypeDeviceID',
      NSPrivacyCollectedDataTypeLinked: true,
      NSPrivacyCollectedDataTypeTracking: false,
      NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
    },
    {
      NSPrivacyCollectedDataType: 'NSPrivacyCollectedDataTypeCoarseLocation',
      NSPrivacyCollectedDataTypeLinked: true,
      NSPrivacyCollectedDataTypeTracking: false,
      NSPrivacyCollectedDataTypePurposes: [
        'NSPrivacyCollectedDataTypePurposeAppFunctionality',
        'NSPrivacyCollectedDataTypePurposeProductPersonalization',
      ],
    },
    {
      NSPrivacyCollectedDataType: 'NSPrivacyCollectedDataTypeSensitiveInfo',
      NSPrivacyCollectedDataTypeLinked: true,
      NSPrivacyCollectedDataTypeTracking: false,
      NSPrivacyCollectedDataTypePurposes: [
        'NSPrivacyCollectedDataTypePurposeAppFunctionality',
        'NSPrivacyCollectedDataTypePurposeProductPersonalization',
      ],
    },
    {
      NSPrivacyCollectedDataType: 'NSPrivacyCollectedDataTypeSearchHistory',
      NSPrivacyCollectedDataTypeLinked: false,
      NSPrivacyCollectedDataTypeTracking: false,
      NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAnalytics'],
    },
    {
      NSPrivacyCollectedDataType: 'NSPrivacyCollectedDataTypeProductInteraction',
      NSPrivacyCollectedDataTypeLinked: true,
      NSPrivacyCollectedDataTypeTracking: false,
      NSPrivacyCollectedDataTypePurposes: [
        'NSPrivacyCollectedDataTypePurposeProductPersonalization',
        'NSPrivacyCollectedDataTypePurposeAnalytics',
      ],
    },
    {
      NSPrivacyCollectedDataType: 'NSPrivacyCollectedDataTypeOtherDiagnosticData',
      NSPrivacyCollectedDataTypeLinked: false,
      NSPrivacyCollectedDataTypeTracking: false,
      NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
    },
  ],
  NSPrivacyAccessedAPITypes: [
    {
      NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryDiskSpace',
      NSPrivacyAccessedAPITypeReasons: ['85F4.1', 'E174.1'],
    },
    {
      NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryFileTimestamp',
      NSPrivacyAccessedAPITypeReasons: ['0A2A.1', '3B52.1', 'C617.1'],
    },
    {
      NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategorySystemBootTime',
      NSPrivacyAccessedAPITypeReasons: ['35F9.1'],
    },
    {
      NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryUserDefaults',
      NSPrivacyAccessedAPITypeReasons: ['C56D.1', 'CA92.1'],
    },
  ],
};

function isVariantName(value: string): value is VariantName {
  return (VARIANTS as readonly string[]).includes(value);
}

function nativeText(strings: BuildInput['strings'], key: string): string {
  const text = strings.ios[key];
  if (text === undefined) {
    throw new Error(`native-strings.en.json has no ios.${key}`);
  }
  return text;
}

// The pods of the Google sign-in library that need module maps under static linking: the same three
// lines its config plugin writes into the Podfile.
const GOOGLE_SIGN_IN_PODS = [
  { name: 'AppCheckCore', modular_headers: true },
  { name: 'GoogleUtilities', modular_headers: true },
  { name: 'RecaptchaInterop', modular_headers: true },
];

/** The reversed iOS client id; the same rule as iosUrlSchemeFor in src/platform/auth/google-config.ts. */
export function googleIosUrlScheme(iosClientId: string): string {
  const parts = iosClientId.split('.apps.googleusercontent.com');
  if (parts.length !== 2 || parts[0] === '' || parts[1] !== '') {
    throw new Error('EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID is not an iOS client id');
  }
  return `com.googleusercontent.apps.${parts[0] ?? ''}`;
}

// The variants whose API a release variant may call: its own, and staging's for the store app's closed
// test (D-026). `development` stands for a server on this computer or its network.
const APPROVED_API: Readonly<Record<'staging' | 'production', readonly VariantName[]>> = {
  staging: ['staging'],
  production: ['production', 'staging'],
};

/** The scheme, host and port of an override; an error names the variable, never its value. */
function originOf(value: string): string {
  let url: URL | null;
  try {
    url = new URL(value);
  } catch {
    url = null;
  }
  if (
    url === null ||
    (url.protocol !== 'https:' && url.protocol !== 'http:') ||
    url.username !== '' ||
    url.password !== '' ||
    url.pathname !== '/' ||
    url.search !== '' ||
    url.hash !== ''
  ) {
    throw new Error('EXPO_PUBLIC_API_ORIGIN must be http:// or https:// and a host, nothing more');
  }
  return url.origin;
}

/**
 * The one choice of the server a build calls and the site whose links it opens. Everything the app
 * later reads about them comes from here: `extra.apiOrigin`, `extra.apiVariant`, on which the sign-in
 * rule rests (D-455), and the link host. A blank variable is an unset one.
 *
 * A staging or production app calls the site of its backend and no other. An override may repeat that
 * address; another one is taken only for local work: by the development server, or with
 * `API_VARIANT=development`, and never on the build service.
 */
export function resolveApi(
  variant: VariantName,
  brand: BrandJson,
  env: BuildInput['env'],
): { apiOrigin: string | null; apiVariant: VariantName | null; linkHost: string | null } {
  const named = setValue(env.API_VARIANT);
  if (named !== undefined && !isVariantName(named)) {
    throw new Error('API_VARIANT must be development, staging or production');
  }
  const given = setValue(env.EXPO_PUBLIC_API_ORIGIN);
  const override = given === undefined ? null : originOf(given);
  const linkHost = variant === 'development' ? null : brand.variants[variant].host;
  const isHosted = setValue(env.EAS_BUILD) !== undefined;

  if (variant === 'development' && (named === undefined || named === 'development')) {
    return { apiOrigin: override, apiVariant: named ?? null, linkHost };
  }
  if (variant !== 'development') {
    const isLocal =
      named === 'development' || (named === undefined && env.NODE_ENV === 'development');
    const site = brand.variants[variant].host;
    if (isLocal && !isHosted && override !== null && override !== `https://${site ?? ''}`) {
      return { apiOrigin: override, apiVariant: 'development', linkHost };
    }
    if (named !== undefined && !APPROVED_API[variant].includes(named)) {
      throw new Error(
        named === 'development' && override === null && !isHosted
          ? `API_VARIANT=development needs EXPO_PUBLIC_API_ORIGIN in a ${variant} app`
          : `API_VARIANT names a server that a ${variant} build may not call`,
      );
    }
  }
  const backend = named ?? variant;
  const host = brand.variants[backend].host;
  if (host === null) {
    if (named === undefined && override === null && !isHosted) {
      return { apiOrigin: null, apiVariant: null, linkHost };
    }
    throw new Error(`brand.json variants.${backend}.host is not set`);
  }
  const apiOrigin = `https://${host}`;
  if (override !== null && override !== apiOrigin) {
    throw new Error(
      `EXPO_PUBLIC_API_ORIGIN is not the ${backend} site; for a local server set API_VARIANT=development`,
    );
  }
  return { apiOrigin, apiVariant: named ?? null, linkHost };
}

type VariantIcons = {
  icon: string;
  ios: string | { light: string; dark: string; tinted: string };
  adaptive: NonNullable<NonNullable<ExpoConfig['android']>['adaptiveIcon']>;
};

const ADAPTIVE_MARK = './assets/images/adaptive-icon.png';
const ADAPTIVE_MONOCHROME = './assets/images/adaptive-icon-monochrome.png';

// The three apps can be on one phone, so each has its own icon: the store's is the white mark on the
// gradient field, development's the white mark on ink and staging's the cobalt mark on white. A
// launcher that tints its icons shows the same silhouette for all three; their names differ.
const ICONS: Readonly<Record<VariantName, VariantIcons>> = {
  production: {
    icon: './assets/images/icon.png',
    // In the dark appearance the mark alone on the system's own ground; the tinted one is gray.
    ios: {
      light: './assets/images/icon.png',
      dark: './assets/images/ios-icon-dark.png',
      tinted: './assets/images/ios-icon-tinted.png',
    },
    adaptive: {
      foregroundImage: ADAPTIVE_MARK,
      monochromeImage: ADAPTIVE_MONOCHROME,
      // The background layer is fixed.appIconField, the stops of gradient.hero, drawn with no glow.
      backgroundImage: './assets/images/adaptive-icon-background.png',
    },
  },
  staging: {
    icon: './assets/images/icon-staging.png',
    ios: './assets/images/icon-staging.png',
    adaptive: {
      foregroundImage: './assets/images/adaptive-icon-staging.png',
      monochromeImage: ADAPTIVE_MONOCHROME,
      backgroundColor: '#FFFFFF', // fixed.white
    },
  },
  development: {
    icon: './assets/images/icon-development.png',
    ios: './assets/images/icon-development.png',
    adaptive: {
      foregroundImage: ADAPTIVE_MARK,
      monochromeImage: ADAPTIVE_MONOCHROME,
      backgroundColor: '#111433', // fixed.ink
    },
  },
};

/** The Expo configuration of one variant, built from the brand data, the native texts and the build's variables. */
export function buildConfig(input: BuildInput): ExpoConfig {
  const { variant, brand, strings, env } = input;
  const v = brand.variants[variant];
  const icons = ICONS[variant];
  const isDevelopment = variant === 'development';
  const { owner, projectId } = brand.expo;
  const { apiOrigin, apiVariant, linkHost } = resolveApi(variant, brand, env);
  const googlePlugin: [string, { iosUrlScheme: string }] | null =
    env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID === undefined
      ? null
      : [
          'react-native-nitro-google-signin',
          { iosUrlScheme: googleIosUrlScheme(env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID) },
        ];

  return {
    name: v.displayName,
    slug: brand.slug,
    ...(owner === null ? {} : { owner }),
    scheme: v.scheme,
    version: '1.4.0',
    orientation: 'portrait',
    userInterfaceStyle: 'automatic',
    icon: icons.icon,
    runtimeVersion: { policy: 'fingerprint' },
    ...(projectId === null ? {} : { updates: { url: `https://u.expo.dev/${projectId}` } }),
    ios: {
      bundleIdentifier: v.iosBundleId,
      icon: icons.ios,
      supportsTablet: false,
      usesAppleSignIn: true,
      config: { usesNonExemptEncryption: false },
      privacyManifests: PRIVACY_MANIFESTS,
      ...(linkHost === null
        ? {}
        : {
            associatedDomains: [
              `applinks:${linkHost}`,
              `applinks:go.${linkHost}`,
              // The passkeys of the website are the app's too.
              `webcredentials:${linkHost}`,
            ],
          }),
      entitlements: { 'com.apple.developer.declared-age-range': true },
      infoPlist: {
        NSCalendarsWriteOnlyAccessUsageDescription: nativeText(
          strings,
          'NSCalendarsWriteOnlyAccessUsageDescription',
        ),
        // Written for every variant: Expo's own Info.plist allows plain connections on a local network.
        NSAppTransportSecurity: isDevelopment
          ? { NSAllowsLocalNetworking: true }
          : { NSAllowsArbitraryLoads: false },
      },
    },
    android: {
      package: v.androidPackage,
      // Unsent drafts are on the phone. A restore key is no part of this backup (D-1078).
      allowBackup: false,
      // Expo's own manifest asks to draw over other apps, for React Native's development screens.
      ...(isDevelopment ? {} : { blockedPermissions: ['android.permission.SYSTEM_ALERT_WINDOW'] }),
      adaptiveIcon: icons.adaptive,
      ...(linkHost === null
        ? {}
        : {
            intentFilters: [
              {
                action: 'VIEW',
                autoVerify: true,
                category: ['BROWSABLE', 'DEFAULT'],
                data: [
                  ...LINK_PATH_PREFIXES.map((pathPrefix) => ({
                    scheme: 'https',
                    host: linkHost,
                    pathPrefix,
                  })),
                  { scheme: 'https', host: linkHost, path: '/' },
                ],
              },
            ],
          }),
      ...(env.GOOGLE_SERVICES_JSON === undefined
        ? {}
        : { googleServicesFile: env.GOOGLE_SERVICES_JSON }),
    },
    web: { output: 'single', bundler: 'metro', favicon: './assets/images/favicon.png' },
    // Granular chunking splits the web export's shared code by the routes that need it (D-932).
    experiments: { typedRoutes: true, reactCompiler: true, chunking: { mode: 'granular' } },
    locales: { en: './native-strings.en.json' },
    extra: {
      variant,
      ...(v.host === null ? {} : { host: v.host }),
      ...(apiOrigin === null ? {} : { apiOrigin }),
      ...(apiVariant === null ? {} : { apiVariant }),
      ...(projectId === null ? {} : { eas: { projectId } }),
      // Off until they have been tried on real phones.
      ...(env.PHONE_CHATS === '1' && variant !== 'production' ? { phoneChats: true } : {}),
    },
    plugins: [
      'expo-router',
      // The second link scheme only opens a development server, so only development has it.
      ['expo-dev-client', { launchMode: 'most-recent', addGeneratedScheme: isDevelopment }],
      [
        'expo-build-properties',
        {
          android: { usesCleartextTraffic: isDevelopment, targetSdkVersion: 36 },
          // While the Google plugin entry is omitted, the Google sign-in library is still linked and its
          // pods need the module maps that entry would add, or `pod install` fails (D-169).
          ...(googlePlugin === null ? { ios: { extraPods: GOOGLE_SIGN_IN_PODS } } : {}),
        },
      ],
      [
        'expo-splash-screen',
        {
          image: './assets/images/splash-icon.png',
          imageWidth: 175,
          resizeMode: 'contain',
          backgroundColor: '#F6F7FC', // color.light.bg
          dark: {
            image: './assets/images/splash-icon-dark.png',
            backgroundColor: '#0C0F24', // color.dark.bg
          },
        },
      ],
      [
        'expo-font',
        {
          fonts: [
            ...FONT_NAMES.map((name) => `../../packages/cards/assets/fonts/${name}.ttf`),
            ...SLIDE_FONT_NAMES.map(
              (name) => `../../packages/cards/assets/slide-fonts/${name}.ttf`,
            ),
          ],
        },
      ],
      ['expo-localization', { supportedLocales: { ios: ['en'], android: ['en'] } }],
      ['expo-secure-store', { faceIDPermission: false, configureAndroidBackup: true }],
      [
        'expo-notifications',
        {
          icon: './assets/images/notification-icon.png',
          color: '#3F5BFF', // fixed.notificationTint
          defaultChannel: 'default',
          enableBackgroundRemoteNotifications: false,
        },
      ],
      [
        'expo-location',
        {
          locationWhenInUsePermission: nativeText(strings, 'NSLocationWhenInUseUsageDescription'),
          // Left out, or the library writes a text of its own for each: the app never asks for these.
          locationAlwaysAndWhenInUsePermission: false,
          locationAlwaysPermission: false,
          locationFullAccuracyPermission: false,
          motionUsagePermission: false,
          isIosBackgroundLocationEnabled: false,
          isAndroidBackgroundLocationEnabled: false,
        },
      ],
      [
        'expo-calendar',
        {
          calendarPermission: nativeText(strings, 'NSCalendarsFullAccessUsageDescription'),
          remindersPermission: false,
        },
      ],
      [
        'expo-image-picker',
        {
          photosPermission: nativeText(strings, 'NSPhotoLibraryUsageDescription'),
          // The library can open the camera, and Apple asks every such app what for.
          cameraPermission: nativeText(strings, 'NSCameraUsageDescription'),
          microphonePermission: false, // left out, or the library writes a text of its own
        },
      ],
      [
        'expo-camera',
        {
          cameraPermission: nativeText(strings, 'NSCameraUsageDescription'),
          microphonePermission: false,
          recordAudioAndroid: false,
        },
      ],
      ['expo-video', { supportsBackgroundPlayback: false, supportsPictureInPicture: false }],
      'expo-apple-authentication',
      // Google sign-in on phones; omitted while the iOS client id is unset (OI-google-oauth).
      ...(googlePlugin === null ? [] : [googlePlugin]),
      // expo-age-range ships no config plugin in this SDK; its one setting is the entitlement above.
      '@maplibre/maplibre-react-native',
      'react-native-compressor',
      './newest-link.config.ts',
      './backup-off.config.ts',
      './memory-sampler-off.config.ts',
      './optional-features.config.ts',
    ],
  };
}

function variantFromEnv(value: string | undefined): VariantName {
  if (value === undefined || value === '') {
    return 'development';
  }
  if (!isVariantName(value)) {
    throw new Error('APP_VARIANT must be development, staging or production');
  }
  return value;
}

function setValue(value: string | undefined): string | undefined {
  const text = value?.trim() ?? '';
  return text === '' ? undefined : text;
}

// Expo calls this with its ConfigContext; nothing in it is used, because no static app.json exists.
export default (): ExpoConfig => {
  const brand = require('../../brand.json') as BrandJson; // shape checked by app.config.test.ts
  const strings = require('./native-strings.en.json') as BuildInput['strings']; // shape checked by app.config.test.ts
  const apiOrigin = setValue(process.env.EXPO_PUBLIC_API_ORIGIN);
  const apiVariant = setValue(process.env.API_VARIANT);
  const googleServices = setValue(process.env.GOOGLE_SERVICES_JSON);
  const googleIosClientId = setValue(process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID);
  const easBuild = setValue(process.env.EAS_BUILD);
  const nodeEnv = setValue(process.env.NODE_ENV);
  const phoneChats = setValue(process.env.PHONE_CHATS);
  return buildConfig({
    variant: variantFromEnv(process.env.APP_VARIANT),
    brand,
    strings,
    env: {
      ...(apiOrigin === undefined ? {} : { EXPO_PUBLIC_API_ORIGIN: apiOrigin }),
      ...(apiVariant === undefined ? {} : { API_VARIANT: apiVariant }),
      ...(easBuild === undefined ? {} : { EAS_BUILD: easBuild }),
      ...(nodeEnv === undefined ? {} : { NODE_ENV: nodeEnv }),
      ...(phoneChats === undefined ? {} : { PHONE_CHATS: phoneChats }),
      ...(googleServices === undefined ? {} : { GOOGLE_SERVICES_JSON: googleServices }),
      ...(googleIosClientId === undefined
        ? {}
        : { EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID: googleIosClientId }),
    },
  });
};
