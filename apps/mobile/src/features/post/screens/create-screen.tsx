import { useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import type { CreateFrameProps } from '@/features/post/components/create-frame';
import { CreateFrame } from '@/features/post/components/create-frame';
import { CropStage, CropStrip } from '@/features/post/components/create-crop';
import { useCreateLater } from '@/features/post/components/create-later-loader';
import { LaterFailed, LaterWaiting } from '@/features/post/components/create-later-states';
import { CreateNotice, PickButtons, PickDrop } from '@/features/post/components/create-pick';
import type { CaptureMode } from '@/features/post/components/create-pick';
import { DiscardDialog } from '@/features/post/components/discard-dialog';
import { presentPost, selectedMedia } from '@/features/post/components/present-create';
import { POST_NAMESPACES, usePostT } from '@/features/post/components/use-post-t';
import type { CreateViewModel } from '@/features/post/view-models/create.types';
import { useCreateViewModel } from '@/features/post/view-models/use-create-view-model';
import { head } from '@/platform/head';
import { ScreenVisit } from '@/ui/components/screen';

type Slots = Pick<CreateFrameProps, 'media' | 'mediaFit' | 'controls' | 'notice' | 'primary'>;

/**
 * SCR-create: choosing photos or a video, framing each photo, then the caption and the tags. A
 * screen on a phone and a dialog from the medium shell up, in one frame that stays while the
 * stages change. What the person is doing on a stage is the screen's own: which photo is under the
 * cropper, the caption as typed, and whether the tag picker is open.
 */
export function CreateScreenView({ vm }: { vm: CreateViewModel }): JSX.Element {
  const { t } = usePostT();
  const inDialog = vm.presentation === 'dialog';

  // What the camera was last opened for: a camera that was not allowed is asked for again for it.
  const [mode, setMode] = useState<CaptureMode>('photo');
  // The photo chosen in the strip, with its place then: when it is removed, the photo that takes
  // its place is selected.
  const [chosen, setChosen] = useState<{ id: string; index: number } | null>(null);
  const selected = selectedMedia(vm.media, chosen);

  // The caption as typed. The draft arrives once, and is taken up while nothing else was typed.
  const [caption, setCaption] = useState(vm.draftCaption);
  const [draft, setDraft] = useState(vm.draftCaption);
  if (vm.draftCaption !== draft) {
    setDraft(vm.draftCaption);
    if (caption === draft) {
      setCaption(vm.draftCaption);
    }
  }

  // The details and the tag picker arrive on demand, asked for while photos are being chosen.
  const later = useCreateLater();

  // A search that is under way is a picker in use.
  const [tagsOpen, setTagsOpen] = useState(vm.tagPicker.status !== 'idle');

  const notice: ReactNode =
    vm.failure === null ? null : <CreateNotice vm={vm} mode={mode} key={vm.failure} />;

  const slots = ((): Slots => {
    switch (vm.stage) {
      case 'pick':
        return inDialog
          ? {
              media: <PickDrop vm={vm} />,
              mediaFit: 'inset',
              // The pane at the right holds what went wrong, and nothing else.
              controls: notice,
              notice: null,
              primary: null,
            }
          : {
              media: null,
              mediaFit: 'fill',
              controls: <PickButtons vm={vm} mode={mode} onMode={setMode} />,
              notice: null,
              primary: null,
            };
      case 'crop':
        return {
          media: <CropStage vm={vm} selectedId={selected?.id ?? null} />,
          mediaFit: 'box',
          controls: (
            <CropStrip
              vm={vm}
              selectedId={selected?.id ?? null}
              onSelect={(id) => {
                setChosen({ id, index: vm.media.findIndex((item) => item.id === id) });
              }}
            />
          ),
          notice,
          primary: {
            label: t('post:create.next'),
            onPress: vm.onNext,
            busy: vm.preparing,
            testID: 'post.crop-confirm',
          },
        };
      case 'details': {
        const post = presentPost(vm, t);
        return {
          media: inDialog && later.parts !== null ? <later.parts.DetailsPane vm={vm} /> : null,
          mediaFit: 'fill',
          controls: later.failed ? (
            <LaterFailed onRetry={later.retry} />
          ) : later.parts === null ? (
            <LaterWaiting withPreview={!inDialog} />
          ) : (
            <later.parts.DetailsForm
              vm={vm}
              caption={caption}
              onCaptionChange={(text) => {
                setCaption(text);
                vm.onCaptionChange(text);
              }}
              onOpenTags={() => {
                setTagsOpen(true);
              }}
              withPreview={!inDialog}
            />
          ),
          notice,
          primary: {
            label: post.label,
            // Nothing is posted from a stage whose caption cannot be seen yet.
            disabled: post.disabled || later.parts === null,
            onPress: () => {
              vm.onPost(caption);
            },
            testID: 'post.submit',
          },
        };
      }
    }
  })();

  return (
    <ScreenVisit>
      <CreateFrame
        vm={vm}
        {...slots}
        overlays={
          <>
            {later.parts === null ? null : (
              <later.parts.TagSheet
                vm={vm}
                open={tagsOpen && vm.stage === 'details'}
                onClose={() => {
                  setTagsOpen(false);
                }}
              />
            )}
            <DiscardDialog vm={vm} />
          </>
        }
      />
    </ScreenVisit>
  );
}

/** SCR-create as a route: the screen form, under its own document title. */
export function CreateScreen(): JSX.Element {
  const { t } = useTranslation(POST_NAMESPACES);
  const vm = useCreateViewModel({ presentation: 'screen' });
  return (
    <>
      <head.Title>{t('common:documentTitle', { title: t('post:create.title') })}</head.Title>
      <CreateScreenView vm={vm} />
    </>
  );
}
