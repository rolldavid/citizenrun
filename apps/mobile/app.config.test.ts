import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { APPLE_APP_LINK_COMPONENTS, color, FONT_FILES, fixed, goHost } from '@citizenrun/shared';
import { SLIDE_FONT_FILES } from '@citizenrun/shared/slide';
import { getConfig } from 'expo/config';
import type { ExpoConfig } from 'expo/config';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { buildConfig, googleIosUrlScheme } from './app.config.ts';
import type { BrandJson, BuildInput } from './app.config.ts';
import { keepBackupSetting } from './backup-off.config.ts';
import { switchMemorySamplerOff } from './memory-sampler-off.config.ts';
import { addNewestLink } from './newest-link.config.ts';
import { makeFeaturesOptional } from './optional-features.config.ts';

const MOBILE_DIR = import.meta.dirname;
const ROOT_DIR = resolve(MOBILE_DIR, '../..');

const VariantSchema = z.object({
  displayName: z.string(),
  scheme: z.string(),
  iosBundleId: z.string(),
  androidPackage: z.string(),
  host: z.string().nullable(),
  adminHost: z.string().nullable(),
  appleServicesId: z.string().nullable(),
});

// The shape app.config.ts assumes when it requires brand.json.
const BrandSchema = z.object({
  displayName: z.string(),
  slug: z.string(),
  domain: z.string().nullable(),
  expo: z.object({ owner: z.string().nullable(), projectId: z.string().nullable() }),
  github: z.object({ repository: z.string() }),
  contacts: z.object({
    supportEmail: z.string().nullable(),
    postalAddress: z.string().nullable(),
    dmcaAgent: z.object({
      name: z.string().nullable(),
      address: z.string().nullable(),
      phone: z.string().nullable(),
      email: z.string().nullable(),
    }),
    childSafetyContact: z.object({ name: z.string().nullable(), email: z.string().nullable() }),
  }),
  variants: z.object({
    development: VariantSchema,
    staging: VariantSchema,
    production: VariantSchema,
  }),
});

// The shape app.config.ts assumes when it requires native-strings.en.json.
const StringsSchema = z.object({ ios: z.record(z.string(), z.string()) });

const brand: BrandJson = BrandSchema.parse(
  JSON.parse(readFileSync(resolve(ROOT_DIR, 'brand.json'), 'utf8')),
);
const strings: BuildInput['strings'] = StringsSchema.parse(
  JSON.parse(readFileSync(resolve(MOBILE_DIR, 'native-strings.en.json'), 'utf8')),
);

const VARIANTS = ['development', 'staging', 'production'] as const;

// The app's own rule, loaded through Vitest's resolver: the app's `@/` imports are outside this file's
// type-check project.
const { iosUrlSchemeFor } = await vi.importActual<{ iosUrlSchemeFor: (id: string) => string }>(
  './src/platform/auth/google-config.ts',
);

// The two functions the installed app asks, loaded the same way.
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
const { resolvePhoneApiOrigin } = await vi.importActual<{
  resolvePhoneApiOrigin: (input: {
    extraApiOrigin: unknown;
    variant: unknown;
    apiVariant: unknown;
    hostUri: unknown;
  }) => string | null;
}>('./src/platform/session/origin.ts');
type BuildVariants = { variant: string; apiVariant: string | null };
const { hidesAppleSignIn, readBuildVariants } = await vi.importActual<{
  hidesAppleSignIn: (variants: BuildVariants) => boolean;
  readBuildVariants: (extra: unknown) => BuildVariants;
}>('./src/lib/env.ts');

const EasProfilesSchema = z.object({
  build: z.record(
    z.string(),
    z.object({
      env: z.object({ APP_VARIANT: z.string(), API_VARIANT: z.string().optional() }).optional(),
    }),
  ),
});

const FIXTURE_HOST = 'staging.example.test';

/** The committed brand with no host written in any variant. */
const unhostedBrand: BrandJson = {
  ...brand,
  domain: null,
  variants: {
    development: { ...brand.variants.development, host: null, adminHost: null },
    staging: { ...brand.variants.staging, host: null, adminHost: null },
    production: { ...brand.variants.production, host: null, adminHost: null },
  },
};

/** Fixture owner values and a fixture staging host; production keeps no host. */
const fixtureBrand: BrandJson = {
  ...unhostedBrand,
  expo: { owner: 'fixture-owner', projectId: 'fixture-project' },
  variants: {
    ...unhostedBrand.variants,
    staging: { ...unhostedBrand.variants.staging, host: FIXTURE_HOST },
  },
};

const LINK_PATH_PREFIXES = [
  '/explore',
  '/office/',
  '/c/',
  '/u/',
  '/p/',
  '/campaigns',
  '/chats',
  '/messages',
  '/settings',
  '/activity',
  '/committees/',
  '/measures/',
  '/how-we-count',
  '/corrections',
];

// The config plugins, in the order app.config.ts must keep while the iOS Google client id is unset;
// expo-age-range is left out because it ships no config plugin.
const PLUGIN_ORDER = [
  'expo-router',
  'expo-dev-client',
  'expo-build-properties',
  'expo-splash-screen',
  'expo-font',
  'expo-localization',
  'expo-secure-store',
  'expo-notifications',
  'expo-location',
  'expo-calendar',
  'expo-image-picker',
  'expo-camera',
  'expo-video',
  'expo-apple-authentication',
  '@maplibre/maplibre-react-native',
  'react-native-compressor',
  './newest-link.config.ts',
  './backup-off.config.ts',
  './memory-sampler-off.config.ts',
  './optional-features.config.ts',
];

// What Google Play infers from the camera, microphone and location permissions.
const OPTIONAL_FEATURES = [
  'android.hardware.camera',
  'android.hardware.camera.autofocus',
  'android.hardware.microphone',
  'android.hardware.location',
  'android.hardware.location.gps',
  'android.hardware.location.network',
];

// The Google sign-in library's pods that need module maps, while its own plugin entry is omitted.
const GOOGLE_SIGN_IN_PODS = [
  { name: 'AppCheckCore', modular_headers: true },
  { name: 'GoogleUtilities', modular_headers: true },
  { name: 'RecaptchaInterop', modular_headers: true },
];

// The store privacy label's collected data types, with each one's linkage and sorted purposes (D-355).
const COLLECTED_DATA_TYPES = [
  {
    type: 'NSPrivacyCollectedDataTypeEmailAddress',
    linked: true,
    purposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
  },
  {
    type: 'NSPrivacyCollectedDataTypePhotosorVideos',
    linked: true,
    purposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
  },
  {
    type: 'NSPrivacyCollectedDataTypeEmailsOrTextMessages',
    linked: true,
    purposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
  },
  {
    type: 'NSPrivacyCollectedDataTypeOtherUserContent',
    linked: true,
    purposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
  },
  {
    type: 'NSPrivacyCollectedDataTypeUserID',
    linked: true,
    purposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
  },
  {
    type: 'NSPrivacyCollectedDataTypeDeviceID',
    linked: true,
    purposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
  },
  {
    type: 'NSPrivacyCollectedDataTypeCoarseLocation',
    linked: true,
    purposes: [
      'NSPrivacyCollectedDataTypePurposeAppFunctionality',
      'NSPrivacyCollectedDataTypePurposeProductPersonalization',
    ],
  },
  {
    type: 'NSPrivacyCollectedDataTypeSensitiveInfo',
    linked: true,
    purposes: [
      'NSPrivacyCollectedDataTypePurposeAppFunctionality',
      'NSPrivacyCollectedDataTypePurposeProductPersonalization',
    ],
  },
  {
    type: 'NSPrivacyCollectedDataTypeSearchHistory',
    linked: false,
    purposes: ['NSPrivacyCollectedDataTypePurposeAnalytics'],
  },
  {
    type: 'NSPrivacyCollectedDataTypeProductInteraction',
    linked: true,
    purposes: [
      'NSPrivacyCollectedDataTypePurposeAnalytics',
      'NSPrivacyCollectedDataTypePurposeProductPersonalization',
    ],
  },
  {
    type: 'NSPrivacyCollectedDataTypeOtherDiagnosticData',
    linked: false,
    purposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
  },
];

// The required-reason entries of the native dependencies, sorted by category.
const ACCESSED_API_TYPES = [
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
];

const REQUIRED_REASON_CATEGORIES = [
  'NSPrivacyAccessedAPICategoryFileTimestamp',
  'NSPrivacyAccessedAPICategorySystemBootTime',
  'NSPrivacyAccessedAPICategoryDiskSpace',
  'NSPrivacyAccessedAPICategoryActiveKeyboards',
  'NSPrivacyAccessedAPICategoryUserDefaults',
];

const BuildPropertiesSchema = z.tuple([
  z.literal('expo-build-properties'),
  z.object({
    android: z.object({
      usesCleartextTraffic: z.boolean(),
      targetSdkVersion: z.number().optional(),
      compileSdkVersion: z.number().optional(),
    }),
  }),
]);

const EasSchema = z.object({
  build: z.record(
    z.string(),
    z.looseObject({ ios: z.looseObject({ image: z.string().optional() }).optional() }),
  ),
  submit: z.unknown(),
});

function build(
  variant: BuildInput['variant'],
  options: { brand?: BrandJson; env?: BuildInput['env'] } = {},
): ExpoConfig {
  return buildConfig({
    variant,
    brand: options.brand ?? brand,
    strings,
    env: options.env ?? {},
  });
}

function pluginName(entry: NonNullable<ExpoConfig['plugins']>[number]): unknown {
  return Array.isArray(entry) ? entry[0] : entry;
}

function plugin(config: ExpoConfig, name: string): unknown {
  return config.plugins?.find((entry) => pluginName(entry) === name);
}

function text(key: string): string {
  const value = strings.ios[key];
  if (value === undefined) {
    throw new Error(`native-strings.en.json has no ios.${key}`);
  }
  return value;
}

describe('buildConfig', () => {
  it('Android backs up nothing of any variant', () => {
    for (const variant of ['development', 'staging', 'production'] as const) {
      expect(build(variant).android?.allowBackup, variant).toBe(false);
    }
  });

  it('the Android backup setting stands over a bundled library’s', () => {
    const manifest = (more: Record<string, string> = {}) => ({
      manifest: {
        $: { 'xmlns:android': 'http://schemas.android.com/apk/res/android' },
        queries: [],
        application: [{ $: { 'android:name': '.MainApplication' as const, ...more } }],
      },
    });
    const changed = keepBackupSetting(manifest());
    expect(changed.manifest.$['xmlns:tools']).toBe('http://schemas.android.com/tools');
    expect(changed.manifest.application?.[0]?.$['tools:replace']).toBe('android:allowBackup');
    expect(keepBackupSetting(changed)).toEqual(changed);
    const other = keepBackupSetting(manifest({ 'tools:replace': 'android:label' }));
    expect(other.manifest.application?.[0]?.$['tools:replace']).toBe(
      'android:label,android:allowBackup',
    );
  });

  it('Android’s memory sampler is off, and the other settings of the app stay', () => {
    const manifest = {
      manifest: {
        $: { 'xmlns:android': 'http://schemas.android.com/apk/res/android' },
        queries: [],
        application: [
          {
            $: {
              'android:name': '.MainApplication' as const,
              'android:allowBackup': 'false' as const,
            },
          },
        ],
      },
    };
    expect(switchMemorySamplerOff(manifest).manifest.application?.[0]?.$).toEqual({
      'android:name': '.MainApplication',
      'android:allowBackup': 'false',
      'android:gwpAsanMode': 'never',
    });
  });

  it('a feature an Android library calls required is not, and is named once', () => {
    const manifest = {
      manifest: {
        $: { 'xmlns:android': 'http://schemas.android.com/apk/res/android' },
        queries: [],
        'uses-feature': [
          { $: { 'android:name': 'android.hardware.camera', 'android:required': 'true' as const } },
          { $: { 'android:name': 'android.hardware.wifi', 'android:required': 'true' as const } },
        ],
      },
    };
    const required = (changed: ReturnType<typeof makeFeaturesOptional>) =>
      changed.manifest['uses-feature']?.map(({ $ }) => [$['android:name'], $['android:required']]);
    const changed = makeFeaturesOptional(manifest);
    expect(required(changed)).toEqual([
      ['android.hardware.camera', 'false'],
      ['android.hardware.wifi', 'true'], // no feature this app declares: left as it was
      ...OPTIONAL_FEATURES.slice(1).map((name) => [name, 'false']),
    ]);
    expect(required(makeFeaturesOptional(changed))).toEqual(required(changed));
  });

  it('development uses the development identifiers', () => {
    const config = build('development');
    const v = brand.variants.development;
    expect(config.name).toBe(v.displayName);
    expect(config.scheme).toBe(v.scheme);
    expect(config.ios?.bundleIdentifier).toBe(v.iosBundleId);
    expect(config.android?.package).toBe(v.androidPackage);
    expect(config).not.toHaveProperty('owner');
    expect(config).not.toHaveProperty('updates');
    expect(config.extra).not.toHaveProperty('eas');
    expect(config.ios).not.toHaveProperty('associatedDomains');
    expect(config.android).not.toHaveProperty('intentFilters');
    expect(config.ios?.infoPlist).toMatchObject({
      NSAppTransportSecurity: { NSAllowsLocalNetworking: true },
    });
    expect(plugin(config, 'expo-build-properties')).toEqual([
      'expo-build-properties',
      {
        android: { usesCleartextTraffic: true, targetSdkVersion: 36 },
        ios: { extraPods: GOOGLE_SIGN_IN_PODS },
      },
    ]);
  });

  it('keeps development free of link domains even when its brand host is set', () => {
    const withHost: BrandJson = {
      ...brand,
      variants: {
        ...brand.variants,
        development: { ...brand.variants.development, host: 'dev.example.test' },
      },
    };
    const config = build('development', { brand: withHost });
    expect(config.ios).not.toHaveProperty('associatedDomains');
    expect(config.android).not.toHaveProperty('intentFilters');
  });

  it('staging and production allow no clear text', () => {
    for (const variant of ['staging', 'production'] as const) {
      const config = build(variant);
      expect(config.name).toBe(brand.variants[variant].displayName);
      expect(config.ios?.infoPlist?.NSAppTransportSecurity).toEqual({
        NSAllowsArbitraryLoads: false,
      });
      expect(plugin(config, 'expo-build-properties')).toEqual([
        'expo-build-properties',
        {
          android: { usesCleartextTraffic: false, targetSdkVersion: 36 },
          ios: { extraPods: GOOGLE_SIGN_IN_PODS },
        },
      ]);
    }
  });

  it('every variant asks for the age-range entitlement and outputs a single-page web build', () => {
    for (const variant of VARIANTS) {
      const config = build(variant);
      expect(config.ios?.entitlements).toEqual({ 'com.apple.developer.declared-age-range': true });
      expect(config.web).toEqual({
        output: 'single',
        bundler: 'metro',
        favicon: './assets/images/favicon.png',
      });
      expect(config.runtimeVersion).toEqual({ policy: 'fingerprint' });
      expect(config.experiments).toEqual({
        typedRoutes: true,
        reactCompiler: true,
        chunking: { mode: 'granular' },
      });
      expect(config.version).toBe('1.4.0');
      expect(config.locales).toEqual({ en: './native-strings.en.json' });
    }
  });

  it('web export uses granular chunking', () => {
    for (const variant of VARIANTS) {
      vi.stubEnv('APP_VARIANT', variant);
      const { exp } = getConfig(MOBILE_DIR, { skipSDKVersionRequirement: true });
      expect(exp.experiments?.chunking?.mode).toBe('granular');
      // Every key the experiments object had before granular chunking is kept.
      expect(exp.experiments).toMatchObject({ typedRoutes: true, reactCompiler: true });
      expect(Object.keys(exp.experiments ?? {}).sort()).toEqual([
        'chunking',
        'reactCompiler',
        'typedRoutes',
      ]);
    }
  });

  it('the committee, measure, method and corrections pages open in the app', () => {
    const data = build('staging', { brand: fixtureBrand }).android?.intentFilters?.[0]?.data;
    const prefixes = (Array.isArray(data) ? data : []).map((entry) => entry.pathPrefix);
    expect(prefixes.slice(prefixes.indexOf('/activity'))).toEqual([
      '/activity',
      '/committees/',
      '/measures/',
      '/how-we-count',
      '/corrections',
      undefined, // the root path entry
    ]);
  });

  it('the Android filters list /measures/ for the production variant', () => {
    const withHost: BrandJson = {
      ...fixtureBrand,
      variants: {
        ...fixtureBrand.variants,
        production: { ...fixtureBrand.variants.production, host: 'app.example.test' },
      },
    };
    const data = build('production', { brand: withHost }).android?.intentFilters?.[0]?.data;
    const entries = Array.isArray(data) ? data : [];
    expect(entries).toContainEqual({
      scheme: 'https',
      host: 'app.example.test',
      pathPrefix: '/measures/',
    });
    // The person's record routes ride on `/c/`, already listed.
    expect(entries.map((entry) => entry.pathPrefix)).toContain('/c/');
  });

  it('development has no filter, /measures/ included', () => {
    const withHost: BrandJson = {
      ...fixtureBrand,
      variants: {
        ...fixtureBrand.variants,
        development: { ...fixtureBrand.variants.development, host: 'dev.example.test' },
      },
    };
    expect(build('development', { brand: withHost }).android).not.toHaveProperty('intentFilters');
  });

  it('app links and the association file agree', () => {
    const data = build('staging', { brand: fixtureBrand }).android?.intentFilters?.[0]?.data;
    const entries = Array.isArray(data) ? data : [];
    expect(entries.length).toBeGreaterThan(0);
    const androidMatches = (path: string): boolean =>
      entries.some(
        (entry) =>
          entry.path === path ||
          (entry.pathPrefix !== undefined && path.startsWith(entry.pathPrefix)),
      );
    // Apple's rule: the first matching component decides; `*` is any run of characters.
    const componentPattern = (pattern: string): RegExp =>
      new RegExp(
        `^${pattern
          .split('*')
          .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
          .join('.*')}$`,
      );
    const appleMatches = (path: string): boolean => {
      const first = APPLE_APP_LINK_COMPONENTS.find((component) =>
        componentPattern(component['/']).test(path),
      );
      return first !== undefined && first.exclude !== true;
    };
    const uuid = '00000000-0000-4000-8000-000000000001';
    const samples = [
      '/',
      '/explore',
      '/office/fixture-clerk',
      '/office/fixture-clerk/run',
      '/c/fixture-person',
      '/u/test_user',
      `/p/${uuid}`,
      '/campaigns',
      '/chats',
      '/chats/requests',
      `/chats/dm/${uuid}`,
      '/messages',
      '/messages/requests',
      `/messages/${uuid}`,
      '/settings',
      '/settings/notifications',
      '/activity',
      '/admin',
      '/admin/reports',
      '/welcome',
      '/sign-in',
      '/create',
      '/profile',
      '/onboarding/handle',
      '/privacy',
      '/terms',
      '/content-policy',
      '/child-safety',
      '/delete-account',
      '/dmca',
      '/support',
      '/report-intimate-image',
      '/credits',
      '/unsubscribe',
      '/not-me',
      '/v1/me',
      '/og/office/x.png',
      '/m/posts/x/y/1080.jpg',
      '/tiles/x',
      '/map/style-light.json',
      '/sitemap.xml',
      '/sitemaps/offices-0001.xml.gz',
      '/robots.txt',
    ];
    for (const path of samples) {
      expect(androidMatches(path), path).toBe(appleMatches(path));
    }
    // Both open the app on its own pages and neither on a document page.
    expect(appleMatches('/office/fixture-clerk')).toBe(true);
    expect(androidMatches('/privacy')).toBe(false);
  });

  it('owner values switch fields on', () => {
    const config = build('staging', { brand: fixtureBrand });
    expect(config.owner).toBe('fixture-owner');
    expect(config.updates).toEqual({ url: 'https://u.expo.dev/fixture-project' });
    expect(config.extra).toMatchObject({ eas: { projectId: 'fixture-project' } });
    expect(config.ios?.associatedDomains).toEqual([
      'applinks:staging.example.test',
      'applinks:go.staging.example.test',
      'webcredentials:staging.example.test',
    ]);
    expect(config.android?.intentFilters).toEqual([
      {
        action: 'VIEW',
        autoVerify: true,
        category: ['BROWSABLE', 'DEFAULT'],
        data: [
          ...LINK_PATH_PREFIXES.map((pathPrefix) => ({
            scheme: 'https',
            host: FIXTURE_HOST,
            pathPrefix,
          })),
          { scheme: 'https', host: FIXTURE_HOST, path: '/' },
        ],
      },
    ]);
    // A variant without a host keeps its links off in the same brand.
    expect(build('production', { brand: fixtureBrand }).ios).not.toHaveProperty(
      'associatedDomains',
    );

    for (const variant of ['staging', 'production'] as const) {
      if (brand.variants[variant].host === null) {
        continue;
      }
      expect(build(variant).ios?.associatedDomains?.[1]).toBe(`applinks:${goHost(variant)}`);
    }
  });

  it('the private chats of a phone are on where the build says so, and never in production', () => {
    for (const variant of ['development', 'staging', 'production'] as const) {
      expect(build(variant).extra).not.toHaveProperty('phoneChats');
      const { extra } = build(variant, { env: { PHONE_CHATS: '1' } });
      expect(extra?.['phoneChats']).toBe(variant === 'production' ? undefined : true);
    }
  });

  it('apiOrigin follows its rule', () => {
    const explicit = build('development', {
      env: { EXPO_PUBLIC_API_ORIGIN: 'http://192.0.2.10:8080' },
    }).extra;
    expect(explicit).toMatchObject({ apiOrigin: 'http://192.0.2.10:8080' });
    expect(explicit).not.toHaveProperty('apiVariant');

    expect(
      build('production', { brand: fixtureBrand, env: { API_VARIANT: 'staging' } }).extra,
    ).toMatchObject({ apiOrigin: 'https://staging.example.test', apiVariant: 'staging' });

    expect(() =>
      build('production', { brand: unhostedBrand, env: { API_VARIANT: 'staging' } }),
    ).toThrow('brand.json variants.staging.host is not set');

    // The committed staging host, once written, is the origin a build for it gets.
    const stagingHost = brand.variants.staging.host;
    if (stagingHost !== null) {
      expect(build('production', { env: { API_VARIANT: 'staging' } }).extra).toMatchObject({
        apiOrigin: `https://${stagingHost}`,
        apiVariant: 'staging',
      });
    }

    const unset = build('development').extra;
    expect(unset).toMatchObject({ variant: 'development' });
    expect(unset).not.toHaveProperty('host');
    expect(unset).not.toHaveProperty('apiOrigin');
    expect(unset).not.toHaveProperty('apiVariant');
  });

  describe('the server, the sign-in rule and the link host of every build profile', () => {
    const SITES = { staging: 'https://staging.example.test', production: 'https://example.test' };
    const hosted: BrandJson = {
      ...fixtureBrand,
      variants: {
        ...fixtureBrand.variants,
        production: { ...fixtureBrand.variants.production, host: 'example.test' },
      },
    };
    const LOCAL = 'http://192.0.2.10:8080';

    /** The variables each profile of eas.json gives its build. */
    function profileEnv(name: string): { variant: BuildInput['variant']; env: BuildInput['env'] } {
      const values = EasProfilesSchema.parse(
        JSON.parse(readFileSync(resolve(MOBILE_DIR, 'eas.json'), 'utf8')),
      ).build[name]?.env;
      const variant = VARIANTS.find((entry) => entry === values?.APP_VARIANT);
      if (variant === undefined) {
        throw new Error(`the profile ${name} names no variant`);
      }
      return {
        variant,
        env: values?.API_VARIANT === undefined ? {} : { API_VARIANT: values.API_VARIANT },
      };
    }

    /** What the installed app makes of its configuration, by the app's own functions. */
    function seen(name: string, env: BuildInput['env'], source = hosted) {
      const profile = profileEnv(name);
      const config = build(profile.variant, { brand: source, env: { ...profile.env, ...env } });
      const extra = z.record(z.string(), z.unknown()).parse(config.extra);
      return {
        origin: resolvePhoneApiOrigin({
          extraApiOrigin: extra['apiOrigin'],
          variant: extra['variant'],
          apiVariant: extra['apiVariant'],
          hostUri: '192.0.2.20:8081',
        }),
        hidesApple: hidesAppleSignIn(readBuildVariants(extra)),
        links: config.ios?.associatedDomains?.[0] ?? null,
      };
    }

    const EXPECTED = {
      development: { origin: 'http://192.0.2.20:8080', hidesApple: false, links: null },
      preview: { origin: SITES.staging, hidesApple: false, links: 'applinks:staging.example.test' },
      production: { origin: SITES.production, hidesApple: false, links: 'applinks:example.test' },
      // The store app against staging: its own links, no Apple sign-in (D-455).
      'closed-test': { origin: SITES.staging, hidesApple: true, links: 'applinks:example.test' },
    } as const;
    const names = ['development', 'preview', 'production', 'closed-test'] as const;

    it('an unset, empty or blank address leaves the choice to the profile', () => {
      for (const name of names) {
        for (const env of [
          {},
          { EXPO_PUBLIC_API_ORIGIN: '' },
          { EXPO_PUBLIC_API_ORIGIN: ' \t ' },
          { EAS_BUILD: 'true', EXPO_PUBLIC_API_ORIGIN: ' ' },
        ]) {
          expect(seen(name, env), name).toEqual(EXPECTED[name]);
        }
      }
      expect(seen('production', { API_VARIANT: ' ' })).toEqual(EXPECTED.production);
    });

    it('the approved address may be repeated', () => {
      for (const name of ['preview', 'production', 'closed-test'] as const) {
        const { origin } = EXPECTED[name];
        for (const value of [origin, `${origin}/`, ` ${origin} `]) {
          expect(seen(name, { EXPO_PUBLIC_API_ORIGIN: value, EAS_BUILD: 'true' }), name).toEqual(
            EXPECTED[name],
          );
        }
      }
    });

    it('an address that is none is refused in every profile, and never repeated', () => {
      for (const value of [
        'fixture-secret',
        '192.0.2.10:8080',
        'ftp://fixture-secret.example.test',
        'https://fixture-secret@example.test',
        'https://example.test/fixture-secret',
        'https://example.test?fixture-secret',
      ]) {
        for (const name of names) {
          const attempt = (): unknown => seen(name, { EXPO_PUBLIC_API_ORIGIN: value });
          expect(attempt, `${name} ${value}`).toThrow('EXPO_PUBLIC_API_ORIGIN must be');
          expect(attempt).not.toThrow('fixture-secret');
        }
      }
    });

    it('an address that contradicts the profile is refused', () => {
      for (const [name, value] of [
        ['preview', SITES.production],
        ['production', SITES.staging],
        ['closed-test', SITES.production],
        ['production', 'http://example.test'],
        ['preview', LOCAL],
        ['production', LOCAL],
        ['closed-test', LOCAL],
      ] as const) {
        expect(() => seen(name, { EXPO_PUBLIC_API_ORIGIN: value }), `${name} ${value}`).toThrow(
          'EXPO_PUBLIC_API_ORIGIN is not the',
        );
      }
      expect(() => seen('preview', { API_VARIANT: 'production' })).toThrow('API_VARIANT names');
      expect(() => seen('development', { API_VARIANT: 'fixture' })).toThrow('API_VARIANT must be');
      expect(() => seen('production', { API_VARIANT: 'development' })).toThrow('needs');
    });

    it('local work keeps its overrides, and the build service takes none', () => {
      expect(seen('development', { EXPO_PUBLIC_API_ORIGIN: LOCAL })).toEqual({
        ...EXPECTED.development,
        origin: LOCAL,
      });
      // A development build may also call a hosted site.
      expect(seen('development', { EXPO_PUBLIC_API_ORIGIN: SITES.staging }).origin).toBe(
        SITES.staging,
      );
      const local = { EXPO_PUBLIC_API_ORIGIN: LOCAL };
      for (const env of [
        { ...local, NODE_ENV: 'development' },
        { ...local, API_VARIANT: 'development' },
      ]) {
        expect(seen('preview', env)).toEqual({
          ...EXPECTED.preview,
          origin: LOCAL,
          hidesApple: true,
        });
        expect(() => seen('preview', { ...env, EAS_BUILD: 'true' })).toThrow();
      }
    });

    it('the closed test never takes a local address by the way', () => {
      const env = { EXPO_PUBLIC_API_ORIGIN: LOCAL, NODE_ENV: 'development' };
      expect(() => seen('closed-test', env)).toThrow('EXPO_PUBLIC_API_ORIGIN is not the');
    });

    it('a hosted build needs the site of its server', () => {
      for (const name of ['preview', 'production', 'closed-test']) {
        expect(() => seen(name, { EAS_BUILD: 'true' }, unhostedBrand), name).toThrow(
          'host is not set',
        );
      }
    });

    it("Expo's own loader makes the same choice", () => {
      vi.stubEnv('APP_VARIANT', 'production');
      vi.stubEnv('EXPO_PUBLIC_API_ORIGIN', '  ');
      vi.stubEnv('API_VARIANT', ' staging ');
      const { exp } = getConfig(MOBILE_DIR, { skipSDKVersionRequirement: true });
      const { host } = brand.variants.staging;
      expect(exp.extra).toMatchObject({
        apiVariant: 'staging',
        ...(host === null ? {} : { apiOrigin: `https://${host}` }),
      });
      vi.stubEnv('EXPO_PUBLIC_API_ORIGIN', 'https://another.example.test');
      expect(() => getConfig(MOBILE_DIR, { skipSDKVersionRequirement: true })).toThrow(
        'EXPO_PUBLIC_API_ORIGIN is not the',
      );
    });
  });

  it('extra holds no null value', () => {
    function nullPaths(value: unknown, path: string): string[] {
      if (value === null) {
        return [path];
      }
      if (typeof value !== 'object') {
        return [];
      }
      return Object.entries(value).flatMap(([key, inner]) => nullPaths(inner, `${path}.${key}`));
    }

    const envs: BuildInput['env'][] = [
      {},
      { EXPO_PUBLIC_API_ORIGIN: 'http://192.0.2.10:8080', NODE_ENV: 'development' },
      { API_VARIANT: 'staging' },
      { EXPO_PUBLIC_API_ORIGIN: 'http://192.0.2.10:8080', API_VARIANT: 'development' },
    ];
    for (const variant of VARIANTS) {
      for (const source of [brand, fixtureBrand]) {
        for (const env of envs) {
          const needsHost = env.API_VARIANT === 'staging';
          const config = build(variant, { brand: needsHost ? fixtureBrand : source, env });
          expect(config.extra).toMatchObject({ variant });
          expect(nullPaths(config.extra, 'extra')).toEqual([]);
        }
      }
    }
  });

  it('identity colors are the tokens', () => {
    const config = build('production');
    expect(config.android?.adaptiveIcon).toEqual({
      foregroundImage: './assets/images/adaptive-icon.png',
      monochromeImage: './assets/images/adaptive-icon-monochrome.png',
      backgroundImage: './assets/images/adaptive-icon-background.png',
    });
    // The three layers are files of the app: the mark, the mark alone, and the gradient under it.
    for (const layer of Object.values(config.android?.adaptiveIcon ?? {})) {
      expect(existsSync(resolve(MOBILE_DIR, layer)), layer).toBe(true);
    }
    // iOS takes the same icon in its light appearance, and the mark alone in the other two.
    expect(config.icon).toBe('./assets/images/icon.png');
    expect(config.ios?.icon).toEqual({
      light: './assets/images/icon.png',
      dark: './assets/images/ios-icon-dark.png',
      tinted: './assets/images/ios-icon-tinted.png',
    });
    for (const icon of Object.values(config.ios?.icon ?? {})) {
      expect(existsSync(resolve(MOBILE_DIR, icon)), icon).toBe(true);
    }
    expect(plugin(config, 'expo-splash-screen')).toEqual([
      'expo-splash-screen',
      {
        image: './assets/images/splash-icon.png',
        imageWidth: 175,
        resizeMode: 'contain',
        backgroundColor: color.light.bg,
        dark: { image: './assets/images/splash-icon-dark.png', backgroundColor: color.dark.bg },
      },
    ]);
    expect(plugin(config, 'expo-notifications')).toEqual([
      'expo-notifications',
      {
        icon: './assets/images/notification-icon.png',
        color: fixed.notificationTint,
        defaultChannel: 'default',
        enableBackgroundRemoteNotifications: false,
      },
    ]);
  });

  it('the three variants have icons of their own', () => {
    const [development, staging, production] = (
      ['development', 'staging', 'production'] as const
    ).map((variant) => build(variant));
    expect(development?.icon).toBe('./assets/images/icon-development.png');
    expect(development?.ios?.icon).toBe(development?.icon);
    expect(development?.android?.adaptiveIcon).toEqual({
      foregroundImage: './assets/images/adaptive-icon.png',
      monochromeImage: './assets/images/adaptive-icon-monochrome.png',
      backgroundColor: fixed.ink,
    });
    expect(staging?.icon).toBe('./assets/images/icon-staging.png');
    expect(staging?.ios?.icon).toBe(staging?.icon);
    expect(staging?.android?.adaptiveIcon).toEqual({
      foregroundImage: './assets/images/adaptive-icon-staging.png',
      monochromeImage: './assets/images/adaptive-icon-monochrome.png',
      backgroundColor: fixed.white,
    });
    const icons = [development, staging, production].map((config) => config?.icon ?? '');
    expect(new Set(icons).size).toBe(3);
    const files = [...icons, staging?.android?.adaptiveIcon?.foregroundImage ?? ''];
    for (const file of files) {
      expect(existsSync(resolve(MOBILE_DIR, file)), file).toBe(true);
    }
  });

  it('plugin and permission texts come from the native catalog', () => {
    const config = build('staging');
    expect(config.ios?.infoPlist).toMatchObject({
      NSCalendarsWriteOnlyAccessUsageDescription: text(
        'NSCalendarsWriteOnlyAccessUsageDescription',
      ),
    });
    expect(plugin(config, 'expo-location')).toEqual([
      'expo-location',
      {
        locationWhenInUsePermission: text('NSLocationWhenInUseUsageDescription'),
        locationAlwaysAndWhenInUsePermission: false,
        locationAlwaysPermission: false,
        locationFullAccuracyPermission: false,
        motionUsagePermission: false,
        isIosBackgroundLocationEnabled: false,
        isAndroidBackgroundLocationEnabled: false,
      },
    ]);
    expect(plugin(config, 'expo-calendar')).toEqual([
      'expo-calendar',
      {
        calendarPermission: text('NSCalendarsFullAccessUsageDescription'),
        remindersPermission: false,
      },
    ]);
    expect(text('NSCalendarsFullAccessUsageDescription')).toBe(text('NSCalendarsUsageDescription'));
    expect(plugin(config, 'expo-image-picker')).toEqual([
      'expo-image-picker',
      {
        photosPermission: text('NSPhotoLibraryUsageDescription'),
        cameraPermission: text('NSCameraUsageDescription'),
        microphonePermission: false,
      },
    ]);
    // Reads codes and records nothing.
    expect(plugin(config, 'expo-camera')).toEqual([
      'expo-camera',
      {
        cameraPermission: text('NSCameraUsageDescription'),
        microphonePermission: false,
        recordAudioAndroid: false,
      },
    ]);
    expect(config.plugins?.map(pluginName)).toEqual(PLUGIN_ORDER);
  });

  it('the Android activity keeps the newest link it was opened with', () => {
    const activity = 'class MainActivity : ReactActivity() {\n  fun a() {\n  }\n}\n';
    const changed = addNewestLink(activity);
    expect(changed).toMatch(
      /^class MainActivity : ReactActivity\(\) \{\n {2}fun a\(\) \{\n {2}\}\n[^]*override fun onNewIntent\(intent: android\.content\.Intent\) \{\n {4}setIntent\(intent\)\n {4}super\.onNewIntent\(intent\)\n {2}\}\n[^]*\n\}\n$/,
    );
    expect(addNewestLink(changed)).toBe(changed);
    for (const known of ['fun onNewIntent()', 'fun onDestroy()']) {
      expect(() => addNewestLink(activity.replace('fun a()', known)), known).toThrow('newest-link');
    }
  });

  it('the Android activity built again for another text size does not open its link again', () => {
    const changed = addNewestLink('class MainActivity : ReactActivity() {\n}\n');
    expect(changed).toMatch(
      /override fun onDestroy\(\) \{\n {4}if \(isChangingConfigurations && reactHost\?\.currentReactContext != null\) \{\n {6}intent\?\.data = null\n {4}\}\n {4}super\.onDestroy\(\)\n {2}\}/,
    );
  });

  it('a missing native text stops the build, naming the key', () => {
    const rest = Object.fromEntries(
      Object.entries(strings.ios).filter(([key]) => key !== 'NSPhotoLibraryUsageDescription'),
    );
    expect(() =>
      buildConfig({ variant: 'development', brand, strings: { ios: rest }, env: {} }),
    ).toThrow('native-strings.en.json has no ios.NSPhotoLibraryUsageDescription');
  });

  it('the four fonts and the slide fonts are embedded', () => {
    const fonts = [
      ...Object.values(FONT_FILES).map((name) => `../../packages/cards/assets/fonts/${name}.ttf`),
      ...SLIDE_FONT_FILES.map((name) => `../../packages/cards/assets/slide-fonts/${name}.ttf`),
    ];
    expect(plugin(build('development'), 'expo-font')).toEqual(['expo-font', { fonts }]);
    for (const path of fonts) {
      expect(existsSync(resolve(MOBILE_DIR, path))).toBe(true);
    }
  });

  it('Google services only when given', () => {
    expect(build('production').android).not.toHaveProperty('googleServicesFile');
    expect(
      build('production', { env: { GOOGLE_SERVICES_JSON: 'fixture/google-services.json' } }).android
        ?.googleServicesFile,
    ).toBe('fixture/google-services.json');
  });

  it("no EAS project without the owner's id", () => {
    const withoutProject: BrandJson = { ...brand, expo: { owner: null, projectId: null } };
    const sources = brand.expo.projectId === null ? [brand, withoutProject] : [withoutProject];
    for (const source of sources) {
      for (const variant of VARIANTS) {
        const config = build(variant, { brand: source });
        expect(config).not.toHaveProperty('updates');
        expect(config.extra).not.toHaveProperty('eas');
      }
    }
  });

  it('the EAS project id reaches extra', () => {
    const withProject: BrandJson = {
      ...brand,
      expo: { owner: null, projectId: 'fixture-project' },
    };
    for (const variant of VARIANTS) {
      const config = build(variant, { brand: withProject });
      expect(config.extra).toMatchObject({ eas: { projectId: 'fixture-project' } });
      expect(config.updates).toEqual({ url: 'https://u.expo.dev/fixture-project' });
    }
  });
});

describe('the Google sign-in plugin', () => {
  const FIXTURE_IOS_CLIENT_ID = '123-abc.apps.googleusercontent.com';

  it('the Google plugin is absent while the iOS client id is unset', () => {
    for (const variant of VARIANTS) {
      expect(plugin(build(variant), 'react-native-nitro-google-signin')).toBeUndefined();
    }
  });

  it('the Google plugin carries the reversed iOS client id', () => {
    const config = build('development', {
      env: { EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID: FIXTURE_IOS_CLIENT_ID },
    });
    expect(plugin(config, 'react-native-nitro-google-signin')).toEqual([
      'react-native-nitro-google-signin',
      { iosUrlScheme: 'com.googleusercontent.apps.123-abc' },
    ]);
    const names = config.plugins?.map(pluginName) ?? [];
    expect(names.indexOf('react-native-nitro-google-signin')).toBe(
      names.indexOf('expo-apple-authentication') + 1,
    );
    expect(config.ios).not.toHaveProperty('googleServicesFile');
    expect(config.android).not.toHaveProperty('googleServicesFile');
    // The plugin entry writes the module maps itself, so the build properties do not repeat them.
    expect(plugin(config, 'expo-build-properties')).toEqual([
      'expo-build-properties',
      { android: { usesCleartextTraffic: true, targetSdkVersion: 36 } },
    ]);
  });

  it('the two scheme rules agree', () => {
    for (const id of [
      FIXTURE_IOS_CLIENT_ID,
      '000000000000-fixture.apps.googleusercontent.com',
      '987654321-a1b2c3d4e5f6.apps.googleusercontent.com',
    ]) {
      expect(googleIosUrlScheme(id)).toBe(iosUrlSchemeFor(id));
    }
    expect(() => googleIosUrlScheme('not-a-client-id')).toThrow('EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID');
  });

  it("Expo's loader reads the iOS client id from the environment", () => {
    vi.stubEnv('EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID', '');
    const unset = getConfig(MOBILE_DIR, { skipSDKVersionRequirement: true }).exp;
    expect(plugin(unset, 'react-native-nitro-google-signin')).toBeUndefined();
    vi.stubEnv('EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID', FIXTURE_IOS_CLIENT_ID);
    const set = getConfig(MOBILE_DIR, { skipSDKVersionRequirement: true }).exp;
    expect(plugin(set, 'react-native-nitro-google-signin')).toEqual([
      'react-native-nitro-google-signin',
      { iosUrlScheme: 'com.googleusercontent.apps.123-abc' },
    ]);
  });
});

describe('the app.config.ts default export', () => {
  it("Expo's own loader reads the file", () => {
    for (const variant of VARIANTS) {
      vi.stubEnv('APP_VARIANT', variant);
      const { exp } = getConfig(MOBILE_DIR, { skipSDKVersionRequirement: true });
      expect(exp.name).toBe(brand.variants[variant].displayName);
      expect(exp.extra).toMatchObject({ variant });
    }
  });

  it('defaults to the development variant', () => {
    const { exp } = getConfig(MOBILE_DIR, { skipSDKVersionRequirement: true });
    expect(exp.name).toBe(brand.variants.development.displayName);
  });

  it('refuses an unknown APP_VARIANT, naming the variable', () => {
    vi.stubEnv('APP_VARIANT', 'fixture-variant');
    expect(() => getConfig(MOBILE_DIR, { skipSDKVersionRequirement: true })).toThrow('APP_VARIANT');
  });
});

// What Expo and every plugin write in the end, which no single option shows.
const NativeSchema = z.object({
  _internal: z.object({
    modResults: z.object({
      ios: z.object({
        infoPlist: z.looseObject({
          CFBundleURLTypes: z.array(z.object({ CFBundleURLSchemes: z.array(z.string()) })),
        }),
        entitlements: z.record(z.string(), z.unknown()),
      }),
      android: z.object({
        manifest: z.object({
          manifest: z.object({
            'uses-permission': z.array(z.object({ $: z.record(z.string(), z.string()) })),
            'uses-feature': z.array(z.object({ $: z.record(z.string(), z.string()) })).default([]),
            application: z.array(z.object({ $: z.record(z.string(), z.string()) })),
          }),
        }),
      }),
    }),
  }),
});

function nativeResult(variant: BuildInput['variant']) {
  const expo = resolve(MOBILE_DIR, 'node_modules/expo/bin/cli');
  const output = execFileSync(
    process.execPath,
    [expo, 'config', '--type', 'introspect', '--json'],
    {
      cwd: MOBILE_DIR,
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        APP_VARIANT: variant,
        EXPO_NO_DOTENV: '1',
        EXPO_NO_TELEMETRY: '1',
        EXPO_OFFLINE: '1',
      },
    },
  );
  return NativeSchema.parse(JSON.parse(output))._internal.modResults;
}

describe('the native settings of the store build', () => {
  const { ios, android } = nativeResult('production');

  it('asks an iPhone only for what the app uses, in the catalog’s words', () => {
    const texts = Object.entries(ios.infoPlist).filter(([key]) => key.includes('UsageDescription'));
    // The local network text is the development launcher's; its build step takes it out of a release.
    const asked = texts.filter(([key]) => key !== 'NSLocalNetworkUsageDescription');
    expect(Object.fromEntries(asked)).toEqual(strings.ios);
    expect(ios.infoPlist).not.toHaveProperty('NSLocationTemporaryUsageDescriptionDictionary');
  });

  it('opens only the store app’s own links and runs nothing in the background', () => {
    const { iosBundleId, scheme } = brand.variants.production;
    expect(ios.infoPlist.CFBundleURLTypes.flatMap((type) => type.CFBundleURLSchemes)).toEqual([
      scheme,
      iosBundleId,
    ]);
    expect(ios.infoPlist.UIBackgroundModes ?? []).toEqual([]);
  });

  it('claims sign-in, the age range, push and its own web hosts', () => {
    const host = brand.variants.production.host ?? '';
    expect(ios.entitlements).toEqual({
      'com.apple.developer.applesignin': ['Default'],
      'com.apple.developer.associated-domains': [
        `applinks:${host}`,
        `applinks:go.${host}`,
        `webcredentials:${host}`,
      ],
      'com.apple.developer.declared-age-range': true,
      'aps-environment': 'development', // signing for the store writes production
    });
  });

  it('asks Android for no overlay, microphone, background location, contacts, advertising id or media', () => {
    const permissions = android.manifest.manifest['uses-permission'];
    const kept = permissions.filter(({ $ }) => $['tools:node'] !== 'remove');
    expect(
      kept.map(({ $ }) => $['android:name']?.replace('android.permission.', '')).sort(),
    ).toEqual([
      'ACCESS_COARSE_LOCATION',
      'ACCESS_FINE_LOCATION',
      // The code of a device a person connects is read in the app.
      'CAMERA',
      'INTERNET',
      'READ_CALENDAR',
      // Up to Android 12 only. The camera of Android 9 and older needs the right to write.
      'READ_EXTERNAL_STORAGE',
      'VIBRATE',
      'WRITE_CALENDAR',
      'WRITE_EXTERNAL_STORAGE',
    ]);
    for (const { $ } of kept.filter(({ $ }) => $['android:name']?.includes('STORAGE'))) {
      expect($['android:maxSdkVersion']).toBe('32');
    }
    // Taken out of what a library's own manifest asks for.
    for (const name of ['SYSTEM_ALERT_WINDOW', 'RECORD_AUDIO']) {
      expect(permissions.map(({ $ }) => $)).toContainEqual({
        'android:name': `android.permission.${name}`,
        'tools:node': 'remove',
      });
    }
  });

  it('leaves Android’s memory sampler off', () => {
    expect(android.manifest.manifest.application.map(({ $ }) => $['android:gwpAsanMode'])).toEqual([
      'never',
    ]);
  });

  it('requires no camera, microphone or location of an Android device', () => {
    // Google Play reads a feature out of each of these permissions, as required, where none is declared.
    expect(android.manifest.manifest['uses-feature'].map(({ $ }) => $)).toEqual(
      OPTIONAL_FEATURES.map((name) => ({ 'android:name': name, 'android:required': 'false' })),
    );
  });
});

const PackageSchema = z.object({
  dependencies: z.record(z.string(), z.string()),
  expo: z.object({
    autolinking: z.object({ ios: z.object({ buildFromSource: z.array(z.string()) }) }),
  }),
});

describe('the store build', () => {
  const eas = EasSchema.parse(
    JSON.parse(readFileSync(new URL('./eas.json', import.meta.url), 'utf8')),
  );

  function manifestOf(variant: BuildInput['variant']) {
    const manifest = build(variant).ios?.privacyManifests;
    if (manifest === undefined) {
      throw new Error(`${variant} has no privacy manifest`);
    }
    return manifest;
  }

  function androidProperties(variant: BuildInput['variant']) {
    return BuildPropertiesSchema.parse(plugin(build(variant), 'expo-build-properties'))[1].android;
  }

  it('builds from source every module whose prebuilt copy brings SDWebImage without its privacy manifest', () => {
    // Apple's list names SDWebImage. Its pod carries the manifest; Expo's prebuilt framework does not.
    const { dependencies, expo } = PackageSchema.parse(
      JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')),
    );
    const bringing = Object.keys(dependencies).filter((name) => {
      const config = resolve(MOBILE_DIR, 'node_modules', name, 'spm.config.json');
      return existsSync(config) && readFileSync(config, 'utf8').includes('/SDWebImage.git');
    });
    // One left prebuilt would bring the framework back for both.
    expect(bringing).toEqual(['expo-image', 'expo-image-manipulator']);
    expect(expo.autolinking.ios.buildFromSource).toEqual(bringing);
  });

  it('mounts nothing on Android while a screen is being attached with a field that focuses itself', () => {
    // A view that is put in during that pass leaves the last one, a form's button, drawn but never updated.
    const source = readFileSync(
      resolve(
        MOBILE_DIR,
        'node_modules/react-native-reanimated/android/src/main/java/com/swmansion/reanimated/NodesManager.kt',
      ),
      'utf8',
    );
    const onUiThread =
      /override fun onEventDispatch[\s\S]*?handleEvent\(event\)([\s\S]*?)\} else \{\s+val eventName/.exec(
        source,
      )?.[1];
    expect(onUiThread?.replace(/\s+/g, ' ').trim()).toBe(
      'if (isInAttachPass(event.viewTag)) { startUpdatingOnAnimationFrame() } else { performOperationsRespectingDrawPass() }',
    );
    expect(source).toContain(
      'parent.isAttachedToWindow && last != null && !last.isAttachedToWindow',
    );
    // Text nested in text, a link in a sentence, sends its touches under a tag that has no view.
    // Asking for that view throws, and nothing above this would catch it: the app would close.
    expect([...source.matchAll(/resolveView\(/g)]).toHaveLength(1);
    expect(source.replace(/\s+/g, ' ')).toMatch(
      /try \{ mFabricUIManager\.resolveView\(viewTag\) \} catch \(_: IllegalViewOperationException\) \{ (?:\/\/[^{}]*? )?null \} \?: return false/,
    );
  });

  it('the version is 1.4.0 in every variant', () => {
    for (const variant of VARIANTS) {
      expect(build(variant).version, variant).toBe('1.4.0');
    }
  });

  it('the privacy manifest declares no tracking in every variant', () => {
    for (const variant of VARIANTS) {
      expect(manifestOf(variant).NSPrivacyTracking, variant).toBe(false);
      expect(manifestOf(variant).NSPrivacyTrackingDomains, variant).toEqual([]);
    }
  });

  it('the privacy manifest lists the collected data types of the privacy label', () => {
    const declared = (manifestOf('production').NSPrivacyCollectedDataTypes ?? []).map((entry) => ({
      type: entry.NSPrivacyCollectedDataType,
      linked: entry.NSPrivacyCollectedDataTypeLinked,
      purposes: [...entry.NSPrivacyCollectedDataTypePurposes].sort(),
    }));
    const byType = (a: { type: string }, b: { type: string }): number =>
      a.type.localeCompare(b.type);
    expect(declared.sort(byType)).toEqual([...COLLECTED_DATA_TYPES].sort(byType));
  });

  it('no collected data type is used for tracking or advertising', () => {
    const entries = manifestOf('production').NSPrivacyCollectedDataTypes ?? [];
    expect(entries).toHaveLength(11);
    for (const entry of entries) {
      expect(entry.NSPrivacyCollectedDataTypeTracking, entry.NSPrivacyCollectedDataType).toBe(
        false,
      );
      expect(entry.NSPrivacyCollectedDataTypePurposes).not.toContain(
        'NSPrivacyCollectedDataTypePurposeThirdPartyAdvertising',
      );
      expect(entry.NSPrivacyCollectedDataTypePurposes).not.toContain(
        'NSPrivacyCollectedDataTypePurposeDeveloperAdvertising',
      );
    }
  });

  it('the privacy manifest lists every required-reason entry of the native dependencies', () => {
    const declared = (manifestOf('production').NSPrivacyAccessedAPITypes ?? [])
      .map((entry) => ({
        NSPrivacyAccessedAPIType: entry.NSPrivacyAccessedAPIType,
        NSPrivacyAccessedAPITypeReasons: [...entry.NSPrivacyAccessedAPITypeReasons].sort(),
      }))
      .sort((a, b) => a.NSPrivacyAccessedAPIType.localeCompare(b.NSPrivacyAccessedAPIType));
    expect(declared).toEqual(ACCESSED_API_TYPES);
  });

  it('every required-reason entry names a known category and a reason code', () => {
    const entries = manifestOf('production').NSPrivacyAccessedAPITypes ?? [];
    const categories = entries.map((entry) => entry.NSPrivacyAccessedAPIType);
    expect(categories.length).toBeGreaterThan(0);
    expect(new Set(categories).size).toBe(categories.length);
    for (const entry of entries) {
      expect(REQUIRED_REASON_CATEGORIES).toContain(entry.NSPrivacyAccessedAPIType);
      expect(entry.NSPrivacyAccessedAPITypeReasons.length).toBeGreaterThan(0);
      for (const reason of entry.NSPrivacyAccessedAPITypeReasons) {
        expect(reason).toMatch(/^[0-9A-F]{4}\.[0-9]$/);
      }
    }
  });

  it('every variant carries the same privacy manifest', () => {
    expect(manifestOf('development')).toEqual(manifestOf('production'));
    expect(manifestOf('staging')).toEqual(manifestOf('production'));
  });

  it('export compliance declares standard encryption only in every variant', () => {
    for (const variant of VARIANTS) {
      expect(build(variant).ios?.config?.usesNonExemptEncryption, variant).toBe(false);
    }
  });

  it('the Android target API level is 36 in every variant', () => {
    for (const variant of VARIANTS) {
      expect(androidProperties(variant).targetSdkVersion, variant).toBe(36);
      expect(androidProperties(variant).compileSdkVersion, variant).toBeUndefined();
    }
  });

  it('clear text is allowed in development only', () => {
    expect(androidProperties('development').usesCleartextTraffic).toBe(true);
    expect(androidProperties('staging').usesCleartextTraffic).toBe(false);
    expect(androidProperties('production').usesCleartextTraffic).toBe(false);
  });

  it('the production profile pins the Xcode image', () => {
    expect(eas.build.production?.ios?.image).toBe('macos-tahoe-26.6-xcode-27.1');
  });

  it('no other build profile sets an iOS image', () => {
    const others = Object.entries(eas.build).filter(([name]) => name !== 'production');
    expect(others.length).toBeGreaterThan(0);
    for (const [name, profile] of others) {
      expect(profile.ios?.image, name).toBeUndefined();
    }
  });

  it('the submit block stays empty until the store keys exist', () => {
    expect(eas.submit).toEqual({ production: {} });
  });
});
