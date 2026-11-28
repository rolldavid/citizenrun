import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const BookmarkFilledIcon: IconComponent = (props) =>
  drawIcon(
    { d: 'M8.500 4h7a2 2 0 0 1 2 2v14L12 16.200 6.500 20V6a2 2 0 0 1 2-2z', filled: true },
    props,
  );
