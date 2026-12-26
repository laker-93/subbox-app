import type { ReactNode } from 'react';

import { Group } from '/@/shared/components/group/group';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';

export interface TrackRowProps {
    album?: null | string;
    artist: string;
    /** The right-hand side: a status badge, a duration and size, a reason. */
    detail?: ReactNode;
    title: string;
}

/** What a row takes up, gap included. TrackList places rows by it, so a title is one line. */
export const TRACK_ROW_HEIGHT = 44;

/**
 * One track in a review list.
 *
 * Every list in Sync (missing, already present, metadata updates, conflicts)
 * is this row with something different on the right. Six handwritten copies had
 * already drifted on whether the album is shown at all.
 */
export const TrackRow = ({ album, artist, detail, title }: TrackRowProps) => (
    <Group
        gap="md"
        h={TRACK_ROW_HEIGHT}
        style={{
            borderRadius: 'var(--theme-radius-sm)',
            padding: '0 var(--theme-spacing-sm)',
        }}
        wrap="nowrap"
    >
        <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
            <Text fw={500} size="sm" truncate>
                {title}
            </Text>
            <Text c="dimmed" size="xs" truncate>
                {artist}
                {album ? ` · ${album}` : ''}
            </Text>
        </Stack>
        {detail}
    </Group>
);
