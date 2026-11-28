import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const HomeIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M4.5 10.3 12 4l7.5 6.3V18a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2zM9.5 20v-5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v5',
      filled: false,
    },
    props,
  );
