import type { JSX } from 'react';

import type { CreateViewModel } from '@/features/post/view-models/create.types';
import { Banner } from '@/ui/components/banner';
import { Notice } from '@/ui/components/notice';
import type { NoticeProps } from '@/ui/components/notice';

import { pausedBannerText, presentFailure } from './present-create';
import { usePostT } from './use-post-t';

/** What the camera is opened for. */
export type CaptureMode = 'photo' | 'video';

/**
 * The failure of the screen as one notice: its sentence and, where the person can put it right,
 * the one way to do so. A blocked permission opens the app's settings; a camera that was not
 * allowed is asked for again, for what was being taken.
 */
export function CreateNotice({
  vm,
  mode,
  inPane,
}: {
  vm: CreateViewModel;
  mode: CaptureMode;
  /** In the pane beside a slide, which is as narrow as a phone. */
  inPane: boolean;
}): JSX.Element | null {
  const { t } = usePostT();
  const failure = presentFailure(vm, t);
  if (failure === null) {
    return null;
  }
  const action = ((): NoticeProps['action'] => {
    switch (failure.action) {
      case 'openSettings':
        return {
          label: t('common:device.openSettings'),
          onPress: vm.onOpenSettings,
          testID: 'post.failure-settings',
        };
      case 'allow':
        return {
          label: t('common:device.allow'),
          onPress: () => {
            vm.onCapture(mode);
          },
          testID: 'post.failure-allow',
        };
      case null:
        return undefined;
    }
  })();
  return (
    <Notice
      kind={failure.kind}
      text={failure.text}
      {...(action === undefined ? {} : { action })}
      stacked={inPane}
      testID="post.failure"
    />
  );
}

/** The paused banner: one sentence from edge to edge while posting, uploads or web video are off. */
export function PausedBanner({ vm }: { vm: CreateViewModel }): JSX.Element | null {
  const { t } = usePostT();
  const text = pausedBannerText(vm, t);
  return text === null ? null : <Banner kind="info" text={text} testID="post.paused-banner" />;
}
