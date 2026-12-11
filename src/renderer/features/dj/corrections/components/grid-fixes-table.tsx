import type { CellComponentProps } from 'react-window-v2';

import dayjs from 'dayjs';
import { MouseEvent, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import {
    ItemTableList,
    TableItemProps,
} from '/@/renderer/components/item-list/item-table-list/item-table-list';
import {
    ItemTableListColumn,
    TableColumnContainer,
    TableColumnTextContainer,
} from '/@/renderer/components/item-list/item-table-list/item-table-list-column';
import {
    ItemControls,
    ItemListColumnSort,
    ItemTableListColumnConfig,
} from '/@/renderer/components/item-list/types';
import { useGridCorrectionsAction } from '/@/renderer/features/dj/corrections/hooks/use-grid-corrections';
import {
    correctionBpm,
    describeCorrectionShort,
} from '/@/renderer/features/dj/corrections/utils/describe-correction';
import { useSettingsStore } from '/@/renderer/store';
import { GridCorrection } from '/@/shared/api/pymix/pymix-types';
import { Badge } from '/@/shared/components/badge/badge';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { toast } from '/@/shared/components/toast/toast';
import { useLocalStorage } from '/@/shared/hooks/use-local-storage';
import { LibraryItem, Song, SortOrder } from '/@/shared/types/domain-types';
import { ItemListKey, TableColumn } from '/@/shared/types/types';

// Subbox-only: Grid fixes as a table (subbox-workspace#119). The Tracks view's table, with its
// look (the Tracks table settings), virtualised rows, resizable columns and click-to-sort
// headers, over the grid corrections pymix lists. The order shown is the order Review walks.

export interface GridFixRow {
    _itemType: LibraryItem;
    _serverId: string;
    album: string;
    artist: string;
    at: null | number;
    bpm: null | number;
    change: string;
    id: string;
    item: GridCorrection;
    /** The Navidrome song, when the library has it: the prep view plays from it. */
    songId?: string;
    /** 0 check bar 1, 1 fixed, 2 added: the Status column's order. */
    status: number;
    title: string;
}

const COLUMNS: ItemTableListColumnConfig[] = [
    { align: 'start', id: TableColumn.TITLE, isEnabled: true, pinned: null, width: 220 },
    { align: 'start', id: TableColumn.ARTIST, isEnabled: true, pinned: null, width: 150 },
    { align: 'start', id: TableColumn.ALBUM, isEnabled: true, pinned: null, width: 150 },
    { align: 'start', id: TableColumn.GRID_STATUS, isEnabled: true, pinned: null, width: 140 },
    { align: 'start', id: TableColumn.GRID_CHANGE, isEnabled: true, pinned: null, width: 270 },
    { align: 'end', id: TableColumn.BPM, isEnabled: true, pinned: null, width: 110 },
    { align: 'start', id: TableColumn.GRID_CHECKED, isEnabled: true, pinned: null, width: 130 },
    { align: 'end', id: TableColumn.GRID_ACTIONS, isEnabled: true, pinned: 'right', width: 200 },
];

type SortKey = 'album' | 'artist' | 'at' | 'bpm' | 'change' | 'status' | 'title';

const SORT_KEYS = new Map<TableColumn, SortKey>([
    [TableColumn.ALBUM, 'album'],
    [TableColumn.ARTIST, 'artist'],
    [TableColumn.BPM, 'bpm'],
    [TableColumn.GRID_CHANGE, 'change'],
    [TableColumn.GRID_CHECKED, 'at'],
    [TableColumn.GRID_STATUS, 'status'],
    [TableColumn.TITLE, 'title'],
]);

// Numbers and times start with the biggest and newest; text from A.
const NATURAL: Record<SortKey, SortOrder> = {
    album: SortOrder.ASC,
    artist: SortOrder.ASC,
    at: SortOrder.DESC,
    bpm: SortOrder.DESC,
    change: SortOrder.ASC,
    status: SortOrder.ASC,
    title: SortOrder.ASC,
};

const compare = (a: GridFixRow, b: GridFixRow, key: SortKey) => {
    const x = a[key];
    const y = b[key];
    // Unknowns last, whichever way.
    if (x == null || x === '') return y == null || y === '' ? 0 : 1;
    if (y == null || y === '') return -1;
    if (typeof x === 'number' && typeof y === 'number') return x - y;
    return String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' });
};

export const toGridFixRows = (
    t: ReturnType<typeof useTranslation>['t'],
    items: GridCorrection[],
    songs: Map<string, Song> | undefined,
    serverId: string,
): GridFixRow[] =>
    items.map((item) => {
        const song = songs?.get(item.subbox_id);
        return {
            _itemType: LibraryItem.SONG,
            _serverId: serverId,
            album: song?.album ?? '',
            artist: item.artist || song?.artistName || '',
            at: item.at ?? null,
            bpm: correctionBpm(item),
            change: describeCorrectionShort(t, item),
            id: item.subbox_id,
            item,
            songId: song?.id,
            status: item.needs_check ? 0 : item.kind === 'corrected' ? 1 : 2,
            title: item.name || song?.name || item.subbox_id,
        };
    });

/** Sorted by the header the user clicked, or as pymix listed them. */
export const useGridFixSort = (rows: GridFixRow[]) => {
    // Kept across Review and back, as the Tracks table keeps its sort.
    const [sort, setSort] = useLocalStorage<null | { key: SortKey; order: SortOrder }>({
        defaultValue: null,
        key: 'grid-fixes-sort',
    });
    const onSort = useCallback(
        (columnId: TableColumn) => {
            const key = SORT_KEYS.get(columnId);
            if (!key) return;
            setSort((current) =>
                current?.key === key
                    ? {
                          key,
                          order: current.order === SortOrder.ASC ? SortOrder.DESC : SortOrder.ASC,
                      }
                    : { key, order: NATURAL[key] },
            );
        },
        [setSort],
    );
    const columnSort = useMemo<ItemListColumnSort>(
        () => ({
            columnSortKeys: SORT_KEYS as Map<TableColumn, string>,
            onSort,
            sortBy: sort?.key,
            sortOrder: sort?.order,
        }),
        [onSort, sort],
    );
    const sorted = useMemo(() => {
        if (!sort) return rows;
        const dir = sort.order === SortOrder.ASC ? 1 : -1;
        return [...rows].sort((a, b) => {
            const c = compare(a, b, sort.key);
            // Unknowns stay last when descending too.
            const unknown = (r: GridFixRow) => r[sort.key] == null || r[sort.key] === '';
            if (unknown(a) || unknown(b)) return c;
            return c * dir || compare(a, b, 'title');
        });
    }, [rows, sort]);
    return { columnSort, sorted };
};

const stateKey = {
    kept: 'page.gridFixes.stateKept',
    pending: null,
    replaced: 'page.gridFixes.stateReplaced',
    reverted: 'page.gridFixes.stateReverted',
} as const;

const RowActions = ({
    canEdit,
    onReview,
    row,
}: {
    canEdit: boolean;
    onReview: (row: GridFixRow) => void;
    row: GridFixRow;
}) => {
    const { t } = useTranslation();
    const action = useGridCorrectionsAction();
    const { item } = row;
    // A click on a button is not a click on the row: no selection, and two quick clicks on
    // Keep are not a double-click that opens Review.
    const stop = (fn: () => void) => (e: MouseEvent) => {
        e.stopPropagation();
        fn();
    };
    const act = (what: 'keep' | 'revert') =>
        action.mutate(
            { action: what, subboxIds: [item.subbox_id] },
            {
                onError: () =>
                    toast.error({
                        message: t('page.gridFixes.actionFailed'),
                        title: t('error.genericError', { postProcess: 'sentenceCase' }),
                    }),
            },
        );
    return (
        <Group
            data-kind={item.kind}
            data-name={[item.artist, item.name].filter(Boolean).join(' – ')}
            data-subbox-id={item.subbox_id}
            gap={4}
            justify="flex-end"
            onDoubleClick={(e) => e.stopPropagation()}
            wrap="nowrap"
        >
            <Button onClick={stop(() => onReview(row))} size="compact-sm" variant="subtle">
                {t('page.gridFixes.review', { postProcess: 'sentenceCase' })}
            </Button>
            {item.state === 'pending' && canEdit && (
                <>
                    <Button
                        disabled={action.isPending}
                        onClick={stop(() => act('keep'))}
                        size="compact-sm"
                        variant="default"
                    >
                        {t('page.gridFixes.keep', { postProcess: 'sentenceCase' })}
                    </Button>
                    <Button
                        disabled={action.isPending}
                        onClick={stop(() => act('revert'))}
                        size="compact-sm"
                        variant="subtle"
                    >
                        {t('page.gridFixes.revert', { postProcess: 'sentenceCase' })}
                    </Button>
                </>
            )}
        </Group>
    );
};

// One badge: what the analysis did, and once the user has answered, what they chose.
const StatusBadge = ({ item }: { item: GridCorrection }) => {
    const { t } = useTranslation();
    const state = stateKey[item.state];
    const what = item.needs_check
        ? t('page.gridFixes.needsCheck')
        : item.kind === 'corrected'
          ? t('page.gridFixes.statusFixed')
          : t('page.gridFixes.statusAdded');
    return (
        <Badge
            color={item.needs_check && !state ? 'orange' : undefined}
            size="sm"
            title={state ? `${what} · ${t(state)}` : what}
            variant={state ? 'default' : 'light'}
        >
            {state ? `${what} · ${t(state)}` : what}
        </Badge>
    );
};

const makeCell = (canEdit: boolean, onReview: (row: GridFixRow) => void) => {
    const GridFixCell = (props: CellComponentProps<TableItemProps>) => {
        const type = props.columns[props.columnIndex].id as TableColumn;
        if (props.enableHeader && props.rowIndex === 0) return <ItemTableListColumn {...props} />;
        const row = (props.getRowItem?.(props.rowIndex) ?? props.data[props.rowIndex]) as
            | GridFixRow
            | null
            | undefined;
        const cell = { ...props, controls: props.controls, type };
        if (!row) return <TableColumnTextContainer {...cell}>&nbsp;</TableColumnTextContainer>;
        switch (type) {
            case TableColumn.ALBUM:
                return <TableColumnTextContainer {...cell}>{row.album}</TableColumnTextContainer>;
            case TableColumn.ARTIST:
                return <TableColumnTextContainer {...cell}>{row.artist}</TableColumnTextContainer>;
            case TableColumn.BPM:
                return (
                    <TableColumnTextContainer {...cell}>
                        {row.bpm == null ? '' : row.bpm.toFixed(2)}
                    </TableColumnTextContainer>
                );
            case TableColumn.GRID_ACTIONS:
                return (
                    <TableColumnContainer {...cell}>
                        <RowActions canEdit={canEdit} onReview={onReview} row={row} />
                    </TableColumnContainer>
                );
            case TableColumn.GRID_CHANGE:
                return <TableColumnTextContainer {...cell}>{row.change}</TableColumnTextContainer>;
            case TableColumn.GRID_CHECKED:
                return (
                    <TableColumnTextContainer {...cell}>
                        {row.at ? dayjs.unix(row.at).fromNow() : ''}
                    </TableColumnTextContainer>
                );
            case TableColumn.GRID_STATUS:
                return (
                    <TableColumnContainer {...cell}>
                        <StatusBadge item={row.item} />
                    </TableColumnContainer>
                );
            case TableColumn.TITLE:
                return (
                    <TableColumnTextContainer {...cell}>
                        <span data-grid-fix-title={row.id}>{row.title}</span>
                    </TableColumnTextContainer>
                );
            default:
                return <TableColumnTextContainer {...cell}>&nbsp;</TableColumnTextContainer>;
        }
    };
    return GridFixCell;
};

export const GridFixesTable = ({
    canEdit,
    columnSort,
    onReview,
    rows,
}: {
    canEdit: boolean;
    columnSort: ItemListColumnSort;
    onReview: (row: GridFixRow) => void;
    rows: GridFixRow[];
}) => {
    // The Tracks table's look: its row size, borders and stripes.
    const look = useSettingsStore((s) => s.lists[ItemListKey.SONG]?.table);
    const [widths, setWidths] = useLocalStorage<Partial<Record<TableColumn, number>>>({
        defaultValue: {},
        key: 'grid-fixes-column-widths',
    });
    const [autoFit, setAutoFit] = useLocalStorage<boolean>({
        defaultValue: true,
        key: 'grid-fixes-auto-fit',
    });
    const columns = useMemo(
        () => COLUMNS.map((c) => ({ ...c, width: widths[c.id] ?? c.width })),
        [widths],
    );
    // As the Tracks table does: a resize of an auto-fitting table keeps every column at the
    // width it has on screen and stops fitting, so only the dragged column changes.
    const onColumnResized = useCallback(
        (
            columnId: TableColumn,
            width: number,
            renderedWidths?: Partial<Record<TableColumn, number>>,
        ) => {
            setWidths((current) => ({ ...current, ...renderedWidths, [columnId]: width }));
            if (renderedWidths) setAutoFit(false);
        },
        [setAutoFit, setWidths],
    );
    const CellComponent = useMemo(() => makeCell(canEdit, onReview), [canEdit, onReview]);
    const overrideControls = useMemo<Partial<ItemControls>>(
        () => ({
            onDoubleClick: ({ item }) => {
                if (item) onReview(item as unknown as GridFixRow);
            },
            // No song context menu: a row is a grid change, not a track to queue.
            onMore: () => {},
        }),
        [onReview],
    );

    return (
        <ItemTableList
            autoFitColumns={autoFit}
            CellComponent={CellComponent}
            columns={columns}
            columnSort={columnSort}
            data={rows}
            enableAlternateRowColors={look?.enableAlternateRowColors}
            enableDrag={false}
            enableExpansion={false}
            enableHeader
            enableHorizontalBorders={look?.enableHorizontalBorders}
            enableRowHoverHighlight={look?.enableRowHoverHighlight ?? true}
            enableSelection
            enableSelectionDialog={false}
            enableVerticalBorders={look?.enableVerticalBorders}
            itemType={LibraryItem.SONG}
            onColumnResized={onColumnResized}
            overrideControls={overrideControls}
            size={look?.size ?? 'default'}
        />
    );
};
