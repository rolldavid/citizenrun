import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const ImageIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M6.5 5H17.5A2.5 2.5 0 0 1 20 7.5V16.5A2.5 2.5 0 0 1 17.5 19H6.5A2.5 2.5 0 0 1 4 16.5V7.5A2.5 2.5 0 0 1 6.5 5ZM4.500 16.500 9 12l4 4 2.500-2.500 4 4M15 9v.010',
      filled: false,
    },
    props,
  );
