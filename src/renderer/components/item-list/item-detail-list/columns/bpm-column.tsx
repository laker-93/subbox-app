import { ItemDetailListCellProps } from './types';

import { useGridBpm } from '/@/renderer/features/dj/hooks/use-grid-bpm';

const GridBpm = ({ song }: ItemDetailListCellProps) => useGridBpm(song) ?? <>&nbsp;</>;

export const BpmColumn = ({ song }: ItemDetailListCellProps) => song.bpm || <GridBpm song={song} />;
