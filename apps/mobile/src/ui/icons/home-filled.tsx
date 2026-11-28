import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const HomeFilledIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M4.5 10.3 12 4l7.5 6.3V18a2 2 0 0 1-2 2h-3v-5.500h-5V20h-3a2 2 0 0 1-2-2z',
      filled: true,
    },
    props,
  );
