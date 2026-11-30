// SCR-dev-screens: draws a capture fixture's map from the running stack. A fixture cannot hold the
// stack's MapMeta (its style and tile addresses name the stack's own port), so a fixture that draws
// the map carries a sentinel tile version, and this wrapper puts the stack's own MapMeta, Coverage and
// office types in its place before the view draws it. For development captures only.
import { QueryClientProvider } from '@tanstack/react-query';
import type { JSX } from 'react';

import {
  FIXTURE_BROKEN_MAP_VERSION,
  FIXTURE_LIVE_MAP_VERSION,
  useMapResources,
} from '@/features/explore';
import type { ExploreViewModel } from '@/features/explore';
import { queryClient } from '@/platform/query-client';

type ExploreView = (props: { vm: ExploreViewModel }) => JSX.Element;
type MapResources = ReturnType<typeof useMapResources>;

/** The style a broken fixture points the map at: a file the stack does not serve. */
const MISSING_STYLE_PATH = '/map/style-missing.json';

/** Whether the view-model's map carries one of the sentinel tile versions. */
function carriesSentinel(vm: ExploreViewModel): boolean {
  if (vm.status !== 'ready') return false;
  const version = vm.data.map.props?.meta.tileVersion;
  return version === FIXTURE_LIVE_MAP_VERSION || version === FIXTURE_BROKEN_MAP_VERSION;
}

/**
 * The view-model with the stack's map in place of the sentinel: loading while the resources load,
 * an error when they fail, and once they are ready the props with the live MapMeta, Coverage and
 * office types and nothing else changed. A view-model with no sentinel is returned as it is.
 */
function liveExploreViewModel(
  vm: ExploreViewModel,
  resources: Pick<MapResources, 'meta' | 'coverage' | 'officeTypes' | 'status'>,
): ExploreViewModel {
  if (vm.status !== 'ready' || !carriesSentinel(vm)) return vm;
  const { map } = vm.data;
  const props = map.props;
  if (props === null) return vm;
  const { meta, coverage, officeTypes } = resources;
  if (resources.status === 'error') {
    return { ...vm, data: { ...vm.data, map: { ...map, status: 'error', props: null } } };
  }
  if (
    resources.status === 'loading' ||
    meta === null ||
    coverage === null ||
    officeTypes === null
  ) {
    return { ...vm, data: { ...vm.data, map: { ...map, status: 'loading', props: null } } };
  }
  const liveMeta =
    props.meta.tileVersion === FIXTURE_BROKEN_MAP_VERSION
      ? {
          ...meta,
          styles: {
            light: new URL(MISSING_STYLE_PATH, meta.styles.light).toString(),
            dark: new URL(MISSING_STYLE_PATH, meta.styles.light).toString(),
          },
        }
      : meta;
  return {
    ...vm,
    data: {
      ...vm.data,
      map: { ...map, props: { ...props, meta: liveMeta, coverage, officeTypes } },
    },
  };
}

function LiveMapView(props: { View: ExploreView; vm: ExploreViewModel }): JSX.Element {
  const { View, vm } = props;
  const resources = useMapResources();
  return <View vm={liveExploreViewModel(vm, resources)} />;
}

/**
 * Wraps Explore's view so a fixture with a sentinel tile version draws the running stack's map. The
 * fixture may be drawn outside the app's providers (the registry's own tests), so the live part
 * brings the app's query client with it.
 */
export function withLiveExploreMap(View: ExploreView): ExploreView {
  function LiveExploreMap(props: { vm: ExploreViewModel }): JSX.Element {
    if (!carriesSentinel(props.vm)) return <View vm={props.vm} />;
    return (
      <QueryClientProvider client={queryClient.get()}>
        <LiveMapView View={View} vm={props.vm} />
      </QueryClientProvider>
    );
  }
  return LiveExploreMap;
}
