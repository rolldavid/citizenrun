import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const PlayFilledIcon: IconComponent = (props) =>
  drawIcon({ d: 'M8 5.500v13l10.500-6.500z', filled: true }, props);
