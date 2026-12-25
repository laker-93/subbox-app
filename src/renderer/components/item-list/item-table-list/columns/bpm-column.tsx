import { NumericColumn } from '/@/renderer/components/item-list/item-table-list/columns/numeric-column';
import {
    ColumnNullFallback,
    ColumnSkeletonFixed,
    ItemTableListInnerColumn,
    TableColumnTextContainer,
} from '/@/renderer/components/item-list/item-table-list/item-table-list-column';
import { useGridBpm } from '/@/renderer/features/dj/hooks/use-grid-bpm';
import { Song } from '/@/shared/types/domain-types';

const GridBpmCell = ({ props, song }: { props: ItemTableListInnerColumn; song: Song }) => {
    const bpm = useGridBpm(song);
    if (bpm === null) return <ColumnNullFallback {...props} />;
    return <TableColumnTextContainer {...props}>{bpm}</TableColumnTextContainer>;
};

export const BpmColumn = (props: ItemTableListInnerColumn) => {
    const song = (props.getRowItem?.(props.rowIndex) ??
        (props.data as unknown[])[props.rowIndex]) as Song | undefined;

    if (!song) return <ColumnSkeletonFixed {...props} />;
    if (song.bpm) return <NumericColumn {...props} />;
    return <GridBpmCell props={props} song={song} />;
};
