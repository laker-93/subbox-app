import { useOverlayScrollbars } from 'overlayscrollbars-react';
import { useEffect, useRef } from 'react';
import { List, RowComponentProps } from 'react-window-v2';

import {
    TRACK_ROW_HEIGHT,
    TrackRow,
    type TrackRowProps,
} from '/@/renderer/features/sync/components/shared/track-row';

type RowProps = RowComponentProps<{ row: (track: unknown) => TrackRowProps; tracks: unknown[] }>;

interface TrackListProps<T> {
    /** What a track's row says. */
    row: (track: T) => TrackRowProps;
    tracks: T[];
}

const Row = ({ ariaAttributes, index, row, style, tracks }: RowProps) => (
    <div style={style} {...ariaAttributes}>
        <TrackRow {...row(tracks[index])} />
    </div>
);

/**
 * The tracks of a review list, scrolling in the space left on the screen.
 *
 * Only the rows in view are on the page. A whole library is 8,000 of them, and with all of
 * them there every click on the preview (the cog, a tab, the format) froze the window for
 * seconds while they were drawn again.
 */
export const TrackList = <T,>({ row, tracks }: TrackListProps<T>) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const [initialize, osInstance] = useOverlayScrollbars({
        defer: false,
        options: {
            overflow: { x: 'hidden', y: 'scroll' },
            scrollbars: {
                autoHide: 'leave',
                autoHideDelay: 500,
                pointers: ['mouse', 'pen', 'touch'],
                theme: 'subbox-os-scrollbar',
            },
        },
    });

    useEffect(() => {
        const container = containerRef.current;
        const viewport = container?.firstElementChild as HTMLElement | null;
        if (!container || !viewport) return undefined;
        initialize({ elements: { viewport }, target: container });
        return () => osInstance()?.destroy();
    }, [initialize, osInstance]);

    return (
        <div ref={containerRef} style={{ flex: 1, minHeight: 0 }}>
            <List
                overscanCount={20}
                rowComponent={Row}
                rowCount={tracks.length}
                rowHeight={TRACK_ROW_HEIGHT}
                rowProps={{ row: row as (track: unknown) => TrackRowProps, tracks }}
                style={{ height: '100%' }}
            />
        </div>
    );
};
