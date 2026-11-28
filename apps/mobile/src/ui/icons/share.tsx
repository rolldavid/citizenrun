import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const ShareIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M12 14.500V4M8 7.500 12 4l4 3.500M5 12.500V17a2.500 2.500 0 0 0 2.500 2.500h9A2.500 2.500 0 0 0 19 17v-4.500',
      filled: false,
    },
    props,
  );
