import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './artwork-editor.module.css';

import {
    useArtworkBlobUrl,
    useTrackEdits,
} from '/@/renderer/features/metadata-edit/hooks/use-artwork';
import { artworkSourceLabel } from '/@/renderer/features/metadata-edit/utils/artwork-labels';
import { formatDateRelative } from '/@/renderer/utils/format';
import { FileEdit } from '/@/shared/api/pymix/pymix-types';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';

// A track's artwork edits, newest first (design-metadata-editing.md §4.2). Revert writes
// an edit's `before` back as a new edit. pymix refuses it when the file has changed since,
// which is the case for every edit but the newest one not already reverted, so only that
// row's Revert is enabled (reverting a revert row is a redo). A refusal that still comes
// back, from an edit made elsewhere since the list loaded, is shown on the row.

const Thumb = ({ sha256 }: { sha256: null | string | undefined }) => {
    const blob = useArtworkBlobUrl(sha256);
    return (
        <div className={styles.thumb}>
            {!sha256 ? (
                <Icon icon="x" />
            ) : blob.url ? (
                <img alt="" src={blob.url} />
            ) : (
                <Icon icon="emptyImage" />
            )}
        </div>
    );
};

const HistoryRow = ({
    busy,
    edit,
    latest,
    onRevert,
    readOnly,
}: {
    busy: boolean;
    edit: FileEdit;
    /** The newest edit for this track and field: the only one pymix would revert. */
    latest: boolean;
    onRevert: (editId: number) => Promise<null | string>;
    readOnly?: boolean;
}) => {
    const { t } = useTranslation();
    const [reason, setReason] = useState<null | string>(null);
    const [pending, setPending] = useState(false);

    return (
        <Stack gap={2}>
            <Group className={styles['history-row']} gap="xs" wrap="nowrap">
                <Thumb sha256={edit.before} />
                <Icon icon="arrowRight" />
                <Thumb sha256={edit.after} />
                <div className={styles['history-text']}>
                    <Text size="sm">{artworkSourceLabel(edit.source, t, edit.provenance)}</Text>
                    <Text isMuted size="xs">
                        {formatDateRelative(edit.created_at)}
                    </Text>
                </div>
                {edit.reverted_by ? (
                    <Text isMuted size="xs">
                        {t('page.artworkEdit.revertedBadge')}
                    </Text>
                ) : readOnly ? null : (
                    <Button
                        disabled={busy || !latest}
                        leftSection={<Icon icon="undo" />}
                        loading={pending}
                        onClick={async () => {
                            setReason(null);
                            setPending(true);
                            setReason(await onRevert(edit.id));
                            setPending(false);
                        }}
                        size="compact-sm"
                        tooltip={
                            latest ? undefined : { label: t('page.artworkEdit.revertLatestOnly') }
                        }
                        variant="default"
                    >
                        {t('page.artworkEdit.revert')}
                    </Button>
                )}
            </Group>
            {reason && (
                <Text c="var(--theme-colors-state-error)" size="xs">
                    {reason}
                </Text>
            )}
        </Stack>
    );
};

export const ArtworkHistory = ({
    busy,
    onRevert,
    readOnly,
    subboxId,
}: {
    busy: boolean;
    /** Resolves to null on success, else the reason to show on the row. */
    onRevert: (editId: number) => Promise<null | string>;
    readOnly?: boolean;
    subboxId: string;
}) => {
    const { t } = useTranslation();
    const edits = useTrackEdits(subboxId);

    if (edits.isLoading) return <Spinner />;
    if (edits.isError) {
        return (
            <Text c="var(--theme-colors-state-error)" size="sm">
                {t('page.artworkEdit.historyFailed')}
            </Text>
        );
    }

    const artworkEdits = (edits.data ?? []).filter((e) => e.field === 'artwork');
    if (!artworkEdits.length) {
        return (
            <Text isMuted size="sm">
                {t('page.artworkEdit.historyEmpty')}
            </Text>
        );
    }

    const newestId = Math.max(...artworkEdits.map((e) => e.id));

    return (
        <Stack gap="xs">
            {artworkEdits.map((edit) => (
                <HistoryRow
                    busy={busy}
                    edit={edit}
                    key={edit.id}
                    latest={edit.id === newestId}
                    onRevert={onRevert}
                    readOnly={readOnly}
                />
            ))}
        </Stack>
    );
};
