import { layoutSlide, SlideShapes } from '@citizenrun/cards/slide';
import { newId } from '@citizenrun/shared';
import { File, Paths } from 'expo-file-system';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactElement } from 'react';
import { PixelRatio, Platform, StyleSheet, View } from 'react-native';
import { Image, Svg } from 'react-native-svg';

import { createCaptureQueue, readCapture } from './capture';
import type { CaptureJob } from './capture';
import { RETRY_MS } from './constants';
import type { SlideImage, SlideImageModule, SlideImageOutcome } from './types';

// PM-slide-image on iOS and Android: the Host draws the slide with react-native-svg at the size
// that makes the capture 1080 pixels wide, and the PNG goes to a cache file, which
// upload.preparePhoto encodes like any photo. Both systems draw emoji and other scripts in their
// own fonts.

const FAILED: SlideImageOutcome = { kind: 'failed' };

const queue = createCaptureQueue();

/** The members of expo-file-system's File this module uses (SDK 58). */
type CacheFile = {
  readonly uri: string;
  write(content: string, options: { encoding: 'base64' }): Promise<void>;
  delete(): void;
};

function cacheFile(file: File): CacheFile {
  const members: unknown = file;
  return members as CacheFile; // the web type-check reads the library's web typing, whose File declares none of these members
}

function dropFile(file: CacheFile | null): void {
  try {
    file?.delete();
  } catch {
    // already gone: nothing left to free
  }
}

function Capture({ job }: { job: CaptureJob }): ReactElement {
  const { design, photoUri, done } = job;
  const svg = useRef<Svg>(null);
  const [withPhoto, setWithPhoto] = useState(false);
  const words = useRef<string | null>(null);
  const layout = useMemo(() => layoutSlide(design), [design]);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const look = (): void => {
      svg.current?.toDataURL((png) => {
        if (!active) return;
        const next = readCapture(png, { photo: photoUri !== null, words: words.current });
        if (next === 'done') {
          done(png);
        } else if (next === 'addPhoto') {
          words.current = png;
          setWithPhoto(true);
        } else {
          timer = setTimeout(look, RETRY_MS);
        }
      });
    };
    // The first look waits for the frame that draws what was just mounted.
    timer = setTimeout(look, RETRY_MS);
    return () => {
      active = false;
      if (timer !== null) clearTimeout(timer);
    };
  }, [done, photoUri, withPhoto]);

  const scale = PixelRatio.get();
  return (
    <Svg
      ref={svg}
      width={layout.width / scale}
      height={layout.height / scale}
      viewBox={`0 0 ${String(layout.width)} ${String(layout.height)}`}
    >
      {photoUri !== null && withPhoto ? (
        <Image
          width={layout.width}
          height={layout.height}
          href={{ uri: photoUri }}
          preserveAspectRatio="xMidYMid slice"
        />
      ) : null}
      <SlideShapes layout={layout} />
    </Svg>
  );
}

function Host(): ReactElement | null {
  const job = useSyncExternalStore(queue.subscribe, queue.current, queue.current);
  if (job === null) return null;
  return (
    <View
      style={styles.host}
      pointerEvents="none"
      collapsable={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Capture key={job.id} job={job} />
    </View>
  );
}

const styles = StyleSheet.create({
  host: { position: 'absolute', top: 0, left: 0 },
});

async function render(
  design: Parameters<SlideImageModule['render']>[0],
  photoUri: string | null,
): Promise<SlideImageOutcome> {
  const png = await queue.draw(design, photoUri);
  if (png === null) return FAILED;
  let file: CacheFile | null = null;
  try {
    file = cacheFile(new File(Paths.cache, `slide-${newId()}.png`));
    await file.write(png, { encoding: 'base64' });
    const { width, height } = layoutSlide(design);
    return { kind: 'ready', image: { uri: file.uri, width, height } };
  } catch {
    dropFile(file);
    return FAILED;
  }
}

export const slideImage: SlideImageModule = {
  // The app embeds every face (app.config.ts).
  loadFonts: () => Promise.resolve(),
  render,
  release: (image: SlideImage) => {
    dropFile(cacheFile(new File(image.uri)));
  },
  lift: (face, line) => (Platform.OS === 'ios' ? Math.max((face - line) / 2, 0) : 0),
  Host,
};

export type * from './types';
