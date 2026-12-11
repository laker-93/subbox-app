import isElectron from 'is-electron';
import { type ReactNode, useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
    LibraryRootSetting,
    SelectableList,
    SyncFlow,
    SyncFlowFill,
    SyncLoading,
    SyncSettingsButton,
    SyncSettingsModal,
    SyncSummary,
    useSelection,
} from '/@/renderer/features/sync/components/shared';
import { startRekordboxUpload } from '/@/renderer/features/sync/store/upload-run-store';
import { useCurrentServerWithCredential } from '/@/renderer/store';
import { Button } from '/@/shared/components/button/button';
import { Checkbox } from '/@/shared/components/checkbox/checkbox';
import { Text } from '/@/shared/components/text/text';
import { Tooltip } from '/@/shared/components/tooltip/tooltip';
import { useDisclosure } from '/@/shared/hooks/use-disclosure';

const ipc = isElectron() ? window.api.ipc : null;

interface PlaylistPreview {
    name: string;
    path: string[];
    trackCount: number;
    trackKeys: string[];
    /** The XML's tracks in no playlist, as one entry named NOPLAYLIST (#337). */
    unplaylisted?: boolean;
}

/** The screens before an upload starts. Once one does, its job page shows it (#119). */
type PreRunStep = 'idle' | 'parsing' | 'preview';

interface SyncRekordboxProps {
    /**
     * The Rekordbox/Serato control, rendered on the first screen. Supplied by
     * `SyncUpload` rather than built here so both flows show the identical control in
     * the identical slot, and so switching it swaps this whole component out.
     */
    formatControl?: ReactNode;
}

// JSON rather than a '/' join: names are the raw Rekordbox names and may contain '/',
// which would let folder "A" > playlist "B" and a top-level playlist "A/B" share a key.
function playlistKey(pl: PlaylistPreview): string {
    return JSON.stringify([...pl.path, pl.name]);
}

export const SyncRekordbox = ({ formatControl }: SyncRekordboxProps) => {
    const { t } = useTranslation();
    const currentServer = useCurrentServerWithCredential();
    const [settingsOpened, settingsHandlers] = useDisclosure(false);

    const [localStep, setLocalStep] = useState<PreRunStep>('idle');
    const [xmlPath, setXmlPath] = useState<null | string>(null);
    const [playlists, setPlaylists] = useState<PlaylistPreview[]>([]);
    const {
        selectAll,
        selected: selectedPlaylists,
        selectNone: handleSelectNone,
        setSelected: setSelectedPlaylists,
        toggle: handleTogglePlaylist,
    } = useSelection();
    const [metadataOnly, setMetadataOnly] = useState(false);
    const [localError, setLocalError] = useState<null | string>(null);

    const step = localStep;
    const error = localError;

    const handleSelectXml = useCallback(async () => {
        if (!ipc) return;
        try {
            const filePath = await ipc.invoke('open-file-selector', {
                filters: [{ extensions: ['xml'], name: 'Rekordbox XML' }],
                title: 'Select Rekordbox XML',
            });

            if (!filePath) return;

            setXmlPath(filePath);
            setLocalStep('parsing');
            setLocalError(null);

            const previews: PlaylistPreview[] = await ipc.invoke(
                'sync:parse-rekordbox-xml',
                filePath,
            );
            setPlaylists(previews);
            selectAll(previews.map((p) => playlistKey(p)));
            setLocalStep('preview');
        } catch (err: any) {
            // Main-process extractPlaylists() throws 'Invalid root node' / 'Invalid
            // track' / 'Invalid trackReference' for anything that isn't a real
            // Rekordbox collection XML (wrong schema, truncated/corrupt, or a
            // non-XML file with an .xml extension). Electron's IPC bridge wraps
            // that as "Error invoking remote method '...': Error: <message>" —
            // shown to the user verbatim otherwise.
            const message: string = err?.message || '';
            setLocalError(
                /Invalid root node|Invalid track(Reference)?/.test(message)
                    ? "This doesn't look like a Rekordbox collection XML. In Rekordbox, use File → Export Collection in xml format, then select that file."
                    : message || 'Failed to parse XML',
            );
            setLocalStep('idle');
        }
    }, [selectAll]);

    const handleSelectAll = useCallback(
        () => selectAll(playlists.map((p) => playlistKey(p))),
        [playlists, selectAll],
    );

    const handleUpload = useCallback(() => {
        if (!xmlPath || !currentServer) return;
        setLocalError(null);
        startRekordboxUpload(
            {
                metadataOnly,
                playlistNames: playlists
                    .filter((p) => selectedPlaylists.has(playlistKey(p)))
                    .map((p) => p.name),
                // In metadata-only mode with nothing selected, null tells the backend
                // to process all tracks.
                selectedPlaylistPaths:
                    metadataOnly && selectedPlaylists.size === 0
                        ? null
                        : playlists
                              .filter((p) => selectedPlaylists.has(playlistKey(p)))
                              .map((p) => [...p.path, p.name]),
                xmlPath,
            },
            currentServer,
        );
    }, [currentServer, metadataOnly, playlists, selectedPlaylists, xmlPath]);

    const handleReset = useCallback(() => {
        setLocalStep('idle');
        setXmlPath(null);
        setPlaylists([]);
        setSelectedPlaylists(new Set());
        setLocalError(null);
        setMetadataOnly(false);
    }, [setSelectedPlaylists]);

    // Dedup across selected playlists by track key (same scheme as the upload-time
    // trackMap in main), since a track shared by multiple playlists must only count once.
    const totalSelectedTracks = new Set(
        playlists.filter((p) => selectedPlaylists.has(playlistKey(p))).flatMap((p) => p.trackKeys),
    ).size;

    // ── Idle: source selection ─────────────────────────────────────────────
    if (step === 'idle') {
        return (
            // The same shape as every other Sync screen: title top-left, the line
            // that says what this reads under it, the format control in the body,
            // and the primary button full-width at the bottom of the pane. It used
            // to be a 420px column floating in the middle of the page, which is why
            // Upload and Download read as two different products.
            <SyncFlow
                error={error}
                footer={
                    <Button
                        fullWidth
                        onClick={handleSelectXml}
                        size="md"
                        tooltip={{
                            label: t('page.sync.rekordbox.selectXmlTooltip', {
                                defaultValue:
                                    'In Rekordbox, go to File → Export Collection in xml format, then choose that .xml file here. Sub-box reads your playlists and tracks from it.',
                            }),
                            multiline: true,
                            openDelay: 300,
                            w: 300,
                        }}
                        variant="filled"
                    >
                        {/* No titleCase: it lowercases the acronym, and "Select Xml
                            File" across a full-width button is now the most
                            prominent thing on the screen. */}
                        {t('page.sync.rekordbox.selectXml', {
                            defaultValue: 'Select XML File',
                        })}
                    </Button>
                }
                headerAction={
                    isElectron() ? (
                        <SyncSettingsButton onClick={settingsHandlers.open} />
                    ) : undefined
                }
                subtitle={
                    <Text c="dimmed" size="sm">
                        {/* The how-to (File → Export Collection) is on the button's
                            tooltip, where it is wanted at the moment of clicking
                            rather than before it. */}
                        {t('page.sync.rekordbox.description', {
                            defaultValue:
                                'Sub-box reads a collection XML exported from Rekordbox: your playlists and tracks, cue points and all.',
                        })}
                    </Text>
                }
                title={t('page.sync.rekordbox.title', {
                    defaultValue: 'Sync from Rekordbox',
                    postProcess: 'titleCase',
                })}
            >
                {formatControl}
                <SyncFlowFill />

                <SyncSettingsModal
                    handlers={settingsHandlers}
                    opened={settingsOpened}
                    title="Upload Settings"
                >
                    {/* This device's own library folder (#219): an upload records each
                        track's path under it, for other devices to find it. */}
                    <LibraryRootSetting />
                </SyncSettingsModal>
            </SyncFlow>
        );
    }

    // ── Parsing ────────────────────────────────────────────────────────────
    if (step === 'parsing') {
        return (
            <SyncLoading
                label={t('page.sync.rekordbox.parsing', {
                    defaultValue: 'Parsing Rekordbox XML...',
                })}
            />
        );
    }

    // ── Preview: playlist selection ────────────────────────────────────────
    if (step === 'preview') {
        return (
            <SyncFlow
                error={error}
                footer={
                    <Button
                        disabled={!metadataOnly && selectedPlaylists.size === 0}
                        fullWidth
                        onClick={handleUpload}
                        size="md"
                        style={{ flexShrink: 0 }}
                        tooltip={{
                            label: metadataOnly
                                ? 'Send the selected playlists’ track info to your library without uploading any audio files.'
                                : 'Upload the selected playlists and their audio files to your Sub-box cloud library, then import them so they appear in your collection.',
                            multiline: true,
                            openDelay: 300,
                            w: 300,
                        }}
                        variant="filled"
                    >
                        {/* One word in both modes. The tick box above is the record
                            of which mode this is; the button only has to be the way
                            out of the screen, and it used to restate the choice in
                            three more words that moved under the cursor. */}
                        {t('page.sync.rekordbox.upload', {
                            defaultValue: 'Upload',
                            postProcess: 'titleCase',
                        })}
                    </Button>
                }
                onBack={handleReset}
                subtitle={
                    <Text c="dimmed" size="sm">
                        {xmlPath}
                    </Text>
                }
                title={t('page.sync.rekordbox.previewTitle', {
                    defaultValue: 'Preview Changes',
                    postProcess: 'titleCase',
                })}
            >
                <SyncSummary
                    items={[
                        {
                            label: `${playlists.length} ${playlists.length === 1 ? 'playlist' : 'playlists'}`,
                        },
                        { label: `${selectedPlaylists.size} selected` },
                        { label: `${totalSelectedTracks} tracks` },
                    ]}
                />

                <SelectableList
                    items={playlists.map((pl) => ({
                        detail: `${pl.trackCount} ${pl.trackCount === 1 ? 'track' : 'tracks'}`,
                        id: playlistKey(pl),
                        // Sent to pymix as NOPLAYLIST, but that name told the user
                        // nothing: tracks in no playlist went unsent when it was
                        // unticked or overlooked at the end of the list (#337).
                        label: pl.unplaylisted ? 'Tracks not in any playlist' : pl.name,
                        prefix: pl.path.length > 0 ? `${pl.path.join(' / ')} / ` : undefined,
                        suffix: pl.unplaylisted
                            ? 'added to your library without a playlist'
                            : undefined,
                    }))}
                    onSelectAll={handleSelectAll}
                    onSelectNone={handleSelectNone}
                    onToggle={handleTogglePlaylist}
                    options={
                        <Tooltip
                            label="Only update track info (cue points, ratings, tags) for music already in your library. No audio is uploaded."
                            multiline
                            openDelay={300}
                            position="right"
                            w={300}
                        >
                            <span style={{ width: 'fit-content' }}>
                                <Checkbox
                                    checked={metadataOnly}
                                    label="Import metadata only (no track uploads)"
                                    onChange={(e) => setMetadataOnly(e.currentTarget.checked)}
                                />
                            </span>
                        </Tooltip>
                    }
                    selected={selectedPlaylists}
                />
            </SyncFlow>
        );
    }

    // Once an upload starts, its job's page shows it (upload-job-page.tsx, #119).
    return null;
};
