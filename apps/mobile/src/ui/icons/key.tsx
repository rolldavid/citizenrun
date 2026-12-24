import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const KeyIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M14.500 4a5.500 5.500 0 1 0 3.800 9.500M9.500 12.500 4.500 17.500V20h2.500l1-1v-1.500h1.500l1.500-1.500',
      filled: false,
    },
    props,
  );
