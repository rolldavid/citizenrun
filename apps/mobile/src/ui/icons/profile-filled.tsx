import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const ProfileFilledIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M12 4a3.750 3.750 0 1 0 0 7.500A3.750 3.750 0 0 0 12 4zM4.800 20a7.200 7.200 0 0 1 14.400 0z',
      filled: true,
    },
    props,
  );
