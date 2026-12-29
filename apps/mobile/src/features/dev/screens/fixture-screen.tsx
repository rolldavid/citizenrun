import { assertNever } from '@citizenrun/shared';
import { useEffect } from 'react';
import type { JSX } from 'react';

import { withLiveExploreMap } from '@/features/dev/live-map';
import { SCREEN_FIXTURES } from '@/features/dev/screen-fixtures';
import type { ScreenRegistryEntry, ScreenShell } from '@/features/dev/screen-fixtures';
import { ExploreScreenView } from '@/features/explore';
import { exploreFixtures } from '@/features/explore/fixtures';
import {
  AdultsOnlyScreenView,
  NotFoundScreenView,
  RootLayoutScreenView,
  SystemUpdateScreenView,
} from '@/features/system';
import {
  adultsOnlyFixtures,
  AgreementsScreenView,
  agreementsFixtures,
  systemUpdateFixtures,
} from '@/features/system/fixtures';
import type { RootViewModel } from '@/features/system';
import { NO_BADGES } from '@/lib/nav-items';
import { useRecordCatalogs } from '@/lib/record-catalogs';
import { showSharesOpen } from '@/lib/shares-open';
import { ToastOutlet } from '@/ui/components/toast';
import { AppShell } from '@/ui/shells/app-shell';
import { ACCOUNT } from '@/ui/shells/viewer.fixtures';
import { ThemeProvider, useTheme } from '@/ui/theme';
import { textScale } from '@/ui/tokens';

export type FixtureViewProps = {
  screen: string;
  fixture: string;
  /** Default SCREEN_FIXTURES. */
  registry?: Readonly<Record<string, ScreenRegistryEntry>>;
};

export type FixtureScreenProps = FixtureViewProps & {
  /** The `textScale` query value as the route read it; anything but a number from 1 to 1.3 is 1. */
  textScale?: string | undefined;
  /** `shares=open` draws the controls of the share window, which are closed without an account. */
  shares?: string | undefined;
};

const BARE: ScreenShell = { mode: 'bare' };

/** Explore as its own fixtures draw it, with the running stack's map. */
const ExploreUnder = withLiveExploreMap(ExploreScreenView);

/** The shell around a fixture leads nowhere. */
function stay(): void {
  // nothing to do
}

/**
 * One screen drawn from one named fixture, inside the shell its entry names; a pair the registry
 * does not hold draws the not-found content. It reads no route.
 */
export function FixtureView({
  screen,
  fixture,
  registry = SCREEN_FIXTURES,
}: FixtureViewProps): JSX.Element {
  const entry = Object.hasOwn(registry, screen) ? registry[screen] : undefined;
  const drawn = entry?.render(fixture) ?? null;
  if (entry === undefined || drawn === null) {
    return <NotFoundScreenView />;
  }
  const shell = entry.shell ?? BARE;
  switch (shell.mode) {
    case 'app':
      return (
        <AppShell
          mode="app"
          active={shell.active}
          onNavigate={stay}
          onReselect={stay}
          unread={NO_BADGES}
          viewer={{ ...ACCOUNT, inSettings: screen.startsWith('settings') }}
          search={null}
          topBar={null}
          banner={null}
        >
          {drawn}
        </AppShell>
      );
    case 'bare':
    case 'own':
      return drawn;
    default:
      return assertNever(shell);
  }
}

/** The system screen a root fixture puts in the navigator's place, from that screen's own fixture. */
function systemScreenOf(system: RootViewModel['system']): JSX.Element | null {
  switch (system) {
    case 'update':
      return <SystemUpdateScreenView vm={systemUpdateFixtures.updateNoStore} />;
    case 'adultsOnly':
      return <AdultsOnlyScreenView vm={adultsOnlyFixtures.adultsOnly} />;
    case 'agreements':
    case 'suspended':
    case null:
      return null;
    default:
      return assertNever(system);
  }
}

/**
 * SCR-root-layout around Explore, with the system screen its fixture names: over a hidden Explore,
 * or for the agreements, as a sheet over an Explore that stays in view.
 */
export function RootLayoutFixtureView({ vm }: { vm: RootViewModel }): JSX.Element {
  return (
    <RootLayoutScreenView
      vm={vm}
      systemScreen={systemScreenOf(vm.system)}
      overlay={
        vm.system === 'agreements' ? (
          <AgreementsScreenView vm={agreementsFixtures.agreementsTerms} />
        ) : null
      }
    >
      <ExploreUnder vm={exploreFixtures.exploreGrid} />
    </RootLayoutScreenView>
  );
}

/** The text scale a dev route asks for (PC6A-09). */
function scaleOf(raw: string | undefined): number {
  const asked = Number(raw);
  return Number.isFinite(asked) && asked >= 1 && asked <= textScale.maxLargeRoles ? asked : 1;
}

/** SCR-dev-screens: one fixture, at the text scale the route's query asks for. */
export function FixtureScreen({
  screen,
  fixture,
  registry = SCREEN_FIXTURES,
  textScale: rawTextScale,
  shares,
}: FixtureScreenProps): JSX.Element {
  const theme = useTheme();
  // Every fixture waits for the catalogs that load on demand, so a money screen never shows a key.
  const catalogs = useRecordCatalogs();
  const scale = scaleOf(rawTextScale);
  useEffect(() => {
    showSharesOpen(shares === 'open');
    return () => {
      showSharesOpen(null);
    };
  }, [shares]);
  if (!catalogs) {
    return <></>;
  }
  const view = <FixtureView screen={screen} fixture={fixture} registry={registry} />;
  if (scale === 1) {
    return view;
  }
  return (
    <ThemeProvider choice={theme.name} textScale={scale}>
      {view}
      {/* A toast the screen raises is drawn here, at the text size the screen is drawn at. */}
      <ToastOutlet place="screen" />
    </ThemeProvider>
  );
}
