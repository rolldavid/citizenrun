import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const MessagesFilledIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M5.500 5.500h13a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2zM6.200 8.200 12 13.200l5.800-5z',
      filled: true,
    },
    props,
  );
