import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const CameraIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M5.500 7.500h2.200l1.500-2.300h5.600l1.500 2.300h2.200a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V9.500a2 2 0 0 1 2-2zM12 10a3.200 3.200 0 1 0 0 6.400 3.200 3.200 0 0 0 0-6.400z',
      filled: false,
    },
    props,
  );
