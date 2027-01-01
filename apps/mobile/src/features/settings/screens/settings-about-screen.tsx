import { BRAND, assertNever } from '@citizenrun/shared';
import type { TFunction } from 'i18next';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { SettingsCard, SettingsFrame } from '@/features/settings/components/settings-frame';
import { SETTINGS_NAMESPACES } from '@/features/settings/components/settings-translation';
import type { SettingsT } from '@/features/settings/components/settings-translation';
import { useSettingsPanes } from '@/features/settings/components/use-settings-panes';
import type { SettingsAboutViewModel } from '@/features/settings/view-models/settings-about.types';
import { useSettingsAboutViewModel } from '@/features/settings/view-models/use-settings-about-view-model';
import { useRecordCatalogs } from '@/lib/record-catalogs';
import { head } from '@/platform/head';
import { Link } from '@/ui/components/link';
import { ListRow } from '@/ui/components/list-row';
import { Prose } from '@/ui/components/prose';
import type { ProseBlock } from '@/ui/components/prose';
import { space } from '@/ui/tokens';

type AboutLink = SettingsAboutViewModel['links'][number];

const LINKS: ViewStyle = { marginTop: space.x1 };
/** A source is linked only where its address is a secure one. */
const SECURE = 'https://';

/**
 * Each source once, where it is first given: one publisher gives many files, and the page credits
 * the publisher.
 */
function creditedOnce(
  sources: NonNullable<SettingsAboutViewModel['sources']>,
): NonNullable<SettingsAboutViewModel['sources']> {
  return sources.filter(
    (source, index) => sources.findIndex((other) => other.name === source.name) === index,
  );
}

/** The catalog that names the two method pages. */
const METHOD_NAMESPACES = ['method'] as const;
type MethodT = TFunction<typeof METHOD_NAMESPACES>;

/** A row of the policies list: its title, the id it is found by, and where it leads. */
type AboutRow = {
  title: string;
  testID: string;
  url: string;
  /** True for a page of the app, which the row opens in place; false for a page outside it. */
  internal: boolean;
};

/** The ids of the two rows that lead to the method pages, whose titles load on demand. */
const METHOD_LINKS: ReadonlySet<AboutLink['id']> = new Set(['howWeCount', 'corrections']);

/**
 * A link's row: one literal call per title, so the catalog check can read every key. Null for a
 * method page's row while its catalog (`method`, null) is still loading.
 */
function linkRow(link: AboutLink, t: SettingsT, method: { t: MethodT } | null): AboutRow | null {
  const outside = (title: string, testID: string): AboutRow => ({
    title,
    testID,
    url: link.url,
    internal: false,
  });
  const inside = (title: string, testID: string): AboutRow => ({
    title,
    testID,
    url: link.url,
    internal: true,
  });
  switch (link.id) {
    case 'privacy':
      return outside(t('settings:row.privacyPolicy'), 'settings.about-privacy');
    case 'terms':
      return outside(t('settings:row.terms'), 'settings.about-terms');
    case 'contentPolicy':
      return outside(t('settings:row.contentPolicy'), 'settings.about-content-policy');
    case 'howWeCount':
      return method === null
        ? null
        : inside(method.t('method:title'), 'settings.about-how-we-count');
    case 'corrections':
      return method === null
        ? null
        : inside(method.t('method:corrections.title'), 'settings.about-corrections');
    case 'childSafety':
      return outside(t('settings:about.links.childSafety'), 'settings.about-child-safety');
    case 'deleteAccount':
      return outside(t('settings:about.links.deleteAccount'), 'settings.about-delete-account');
    case 'dmca':
      return outside(t('settings:about.links.dmca'), 'settings.about-dmca');
    case 'support':
      return outside(t('settings:about.links.support'), 'settings.about-support');
    case 'reportIntimateImage':
      return outside(
        t('settings:about.links.reportIntimateImage'),
        'settings.about-report-intimate-image',
      );
    case 'credits':
      return outside(t('settings:about.links.credits'), 'settings.about-credits');
    case 'notices':
      return outside(t('settings:about.links.notices'), 'settings.about-notices');
    default:
      return assertNever(link.id);
  }
}

/**
 * SCR-settings-about: what the app is, the sentence that it is no government's, where its data
 * comes from, and the policies and help pages in the order they are given. The page's own title is
 * the screen's heading, so the app bar carries none.
 */
export function SettingsAboutScreenView({ vm }: { vm: SettingsAboutViewModel }): JSX.Element {
  const { t } = useTranslation(SETTINGS_NAMESPACES);
  const method = useTranslation(METHOD_NAMESPACES);
  // Beside the list the pane's title is the page's, so the page draws none of its own.
  const inPane = useSettingsPanes() !== null;
  const methodLoaded = useRecordCatalogs(vm.links.some((link) => METHOD_LINKS.has(link.id)));
  return (
    <SettingsFrame
      state={{ status: 'ready', data: vm, refreshing: false, stale: false }}
      title={inPane ? t('settings:row.about') : null}
      parentHref="/settings"
      width="longForm"
      firstGroup={null}
      testID="settings.about"
    >
      {(data) => {
        const rows = data.links.flatMap(
          (link) => linkRow(link, t, methodLoaded ? method : null) ?? [],
        );
        // Where the data comes from: the sources as they are given.
        const sources: readonly ProseBlock[] =
          data.sources === null || data.sources.length === 0
            ? []
            : [
                { kind: 'heading', text: t('settings:about.sourcesTitle') },
                {
                  kind: 'list',
                  ordered: false,
                  items: creditedOnce(data.sources).map((source, index) => {
                    // A source's place in the list is its id: the list is drawn as given.
                    const id = `settings.about-source-${String(index)}`;
                    return source.url?.startsWith(SECURE) === true ? (
                      <Link key={id} external={true} href={source.url} testID={id}>
                        {source.name}
                      </Link>
                    ) : (
                      source.name
                    );
                  }),
                },
              ];
        return (
          <>
            <Prose
              blocks={[
                ...(inPane ? [] : [{ kind: 'title' as const, text: BRAND.displayName }]),
                { kind: 'paragraph', text: t('settings:about.what') },
                { kind: 'paragraph', text: t('settings:about.notGovernment') },
                ...sources,
                ...(data.sources === null
                  ? []
                  : [{ kind: 'heading' as const, text: t('settings:about.legalTitle') }]),
              ]}
            />
            {data.sources === null ? null : (
              <View style={LINKS}>
                <SettingsCard>
                  {rows.map((row, index) => (
                    <ListRow
                      key={row.testID}
                      title={row.title}
                      trailing={{ kind: 'chevron' }}
                      // A page of the app opens in place; onOpen takes a page outside it to the browser.
                      {...(row.internal
                        ? { href: row.url }
                        : {
                            onPress: () => {
                              data.onOpen(row.url);
                            },
                          })}
                      divider={index < rows.length - 1}
                      testID={row.testID}
                    />
                  ))}
                </SettingsCard>
              </View>
            )}
          </>
        );
      }}
    </SettingsFrame>
  );
}

export function SettingsAboutScreen(): JSX.Element {
  const { t } = useTranslation(['common', 'settings']);
  const vm = useSettingsAboutViewModel();
  return (
    <>
      <head.Title>{t('common:documentTitle', { title: t('settings:row.about') })}</head.Title>
      <SettingsAboutScreenView vm={vm} />
    </>
  );
}
