import { useCallback, useEffect } from 'react';
import type { JSX } from 'react';

import type { DiscussOutcome } from '@/lib/discuss';
import { useScreenFocused } from '@/lib/navigation';
import { head } from '@/platform/head';
import { Screen } from '@/ui/components/screen';
import { hideToast, showToast } from '@/ui/components/toast';
import { useFocusBackOnReturn } from '@/ui/focus-back';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useAnnouncer } from '@/ui/use-announcer';
import { useFrameRemoval } from '@/ui/use-frame-removal';

import { useCampaignsList } from '../components/campaigns-list-loader';
import { CampaignsWaiting } from '../components/campaigns-waiting';
import { errorSentence, useCampaignsT } from '../components/use-campaigns-t';
import type { CampaignsViewModel } from '../view-models/campaigns.types';
import { useCampaignsViewModel } from '../view-models/use-campaigns-view-model';

/** The Campaigns page in every state, drawn from its view-model. */
export function CampaignsScreenView({ vm }: { vm: CampaignsViewModel }): JSX.Element {
  const t = useCampaignsT();
  const compact = useBreakpoint().breakpoint === 'compact';
  const { parts, failed, retry } = useCampaignsList();
  const { announce, region } = useAnnouncer('campaigns.said');
  const nothingFound =
    vm.answer.status === 'ready' &&
    vm.answer.data.none === 'noMatch' &&
    !vm.search.busy &&
    vm.search.text !== '';
  useEffect(() => {
    if (nothingFound) announce(t('campaigns:noMatch.title'));
  }, [nothingFound, announce, t]);
  return (
    <Screen
      width="page"
      appBar={
        compact
          ? {
              variant: 'screen',
              title: t('campaigns:title'),
              onBack: null,
              action: {
                icon: 'map',
                label: t('campaigns:exploreMap'),
                onPress: vm.onExplore,
                testID: 'campaigns.explore-map',
              },
            }
          : null
      }
      // The list scrolls itself.
      scroll={false}
      offline={vm.answer.status === 'ready' && vm.answer.stale}
      testID="campaigns.screen"
    >
      {parts === null ? (
        <CampaignsWaiting exploreHref={vm.exploreHref} onRetry={failed ? retry : null} />
      ) : (
        <parts.CampaignsList vm={vm} />
      )}
      {region}
    </Screen>
  );
}

/** What stands with a way back into a chat, while this page is the one in front. */
const NOTICE = 'campaigns.notice';

/** The route's screen. Its title names the page and never what is followed or searched for. */
export function CampaignsScreen(): JSX.Element {
  const t = useCampaignsT();
  const onDiscussAnswer = useCallback(
    (outcome: DiscussOutcome, onRejoin: () => void) => {
      switch (outcome.status) {
        case 'joined':
        case 'signIn':
        case 'paused':
          // Another screen is open.
          return;
        case 'left_before':
          showToast({
            kind: 'info',
            text: t('campaigns:discussion.left'),
            testID: NOTICE,
            action: {
              label: t('campaigns:discussion.rejoin'),
              onPress: onRejoin,
              testID: 'campaigns.rejoin',
            },
          });
          return;
        case 'full':
          showToast({ kind: 'info', text: t('campaigns:discussion.full') });
          return;
        case 'unavailable':
          showToast({ kind: 'info', text: t('campaigns:discussion.unavailable') });
          return;
        case 'failed':
          showToast({ kind: 'error', text: errorSentence(outcome.code, t) });
      }
    },
    [t],
  );
  const vm = useCampaignsViewModel({ onDiscussAnswer });
  useFrameRemoval(useCampaignsList(), 'campaigns.list');
  const inFront = useScreenFocused();
  useFocusBackOnReturn(inFront);
  // Its button acts for this page alone.
  useEffect(() => {
    if (!inFront) return undefined;
    return () => {
      hideToast(NOTICE);
    };
  }, [inFront]);
  return (
    <>
      <head.Title>{t('common:documentTitle', { title: t('campaigns:title') })}</head.Title>
      <CampaignsScreenView vm={vm} />
    </>
  );
}
