import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const CommentIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M6 4.500h12A2.500 2.500 0 0 1 20.500 7v7a2.500 2.500 0 0 1-2.500 2.500h-6.500L7.500 20v-3.500H6A2.500 2.500 0 0 1 3.500 14V7A2.500 2.500 0 0 1 6 4.500z',
      filled: false,
    },
    props,
  );
