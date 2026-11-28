import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const TagIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M4.500 6.500a2 2 0 0 1 2-2h5.200l7.800 7.800-6.900 6.900-8.100-7.800zM8.500 8.500v.010',
      filled: false,
    },
    props,
  );
