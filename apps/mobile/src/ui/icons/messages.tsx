import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const MessagesIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M5.500 5.500h13a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2zM4 7.800l8 5.700 8-5.700',
      filled: false,
    },
    props,
  );
