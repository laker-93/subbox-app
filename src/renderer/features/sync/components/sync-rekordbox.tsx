import isElectron from 'is-electron';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { urlConfig } from '/@/renderer/config/url-config';
import {
    DestinationPath,
    LibraryRootSetting,
    PathText,
    SelectableList,
    SyncFlow,
    SyncFlowFill,
    SyncLoading,
    SyncSettingsButton,
    SyncSettingsModal,
    SyncSummary,
    useSelection,
} from '/@/renderer/features/sync/components/shared';
import { useKeptAttempt, useKeptState } from '/@/renderer/features/sync/store/kept-state';
import { startRekordboxUpload } from '/@/renderer/features/sync/store/upload-run-store';
import {
    useCurrentServerWithCredential,
    useRekordboxLibraryFolder,
    useSetRekordboxLibraryFolder,
} from '/@/renderer/store';
import { Button } from '/@/shared/components/button/button';
import { Checkbox } from '/@/shared/components/checkbox/checkbox';
import { Text } from '/@/shared/components/text/text';
import { Tooltip } from '/@/shared/components/tooltip/tooltip';
import { useDisclosure } from '/@/shared/hooks/use-disclosure';

const ipc = isElectron() ? window.api.ipc : null;

/** What reading the library left out, shown on the preview so nothing goes missing silently. */
interface LibraryReadNotes {
    skippedPlaylists: Skipped[];
    skippedTracks: Skipped[];
    warnings: string[];
}

/** What main says about the user's Rekordbox library (#347). */
interface LibraryStatus {
    /** pymix serves the database key, so the library can be read. */
    available: boolean;
    /** The folder holding master.db; null when none was found. */
    path: null | string;
}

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

interface Skipped {
    id: string;
    name: string;
    reason: string;
}

interface SyncRekordboxProps {
    /**
     * The Rekordbox/Serato control, rendered on the first screen. Supplied by
     * `SyncUpload` rather than built here so both flows show the identical control in
     * the identical slot, and so switching it swaps this whole component out.
     */
    formatControl?: ReactNode;
}

/** main prefixes a library error with its code ("[unsupported-version] …"); split it off. */
function libraryError(message: string): { code: null | string; text: string } {
    const m = /\[([a-z-]+)\]\s*(.*)$/s.exec(message);
    return m ? { code: m[1], text: m[2] } : { code: null, text: message };
}

// JSON rather than a '/' join: names are the raw Rekordbox names and may contain '/',
// which would let folder "A" > playlist "B" and a top-level playlist "A/B" share a key.
function playlistKey(pl: PlaylistPreview): string {
    return JSON.stringify([...pl.path, pl.name]);
}

/** "2 tracks (streaming or cloud only)" etc., grouped by reason. */
function summariseSkipped(items: Skipped[], noun: string): string[] {
    const byReason = new Map<string, number>();
    for (const i of items) byReason.set(i.reason, (byReason.get(i.reason) ?? 0) + 1);
    return [...byReason].map(([reason, n]) => `${n} ${noun}${n === 1 ? '' : 's'}: ${reason}`);
}

export const SyncRekordbox = ({ formatControl }: SyncRekordboxProps) => {
    const { t } = useTranslation();
    const currentServer = useCurrentServerWithCredential();
    const [settingsOpened, settingsHandlers] = useDisclosure(false);

    const [localStep, setLocalStep] = useKeptState<PreRunStep>('upload.rekordbox.step', 'idle');
    const [xmlPath, setXmlPath] = useKeptState<null | string>('upload.rekordbox.xmlPath', null);
    // Where the XML came from: the user's library (built from master.db) or a file they picked.
    const [source, setSource] = useKeptState<'library' | 'xml'>('upload.rekordbox.source', 'xml');
    const [libraryStatus, setLibraryStatus] = useState<LibraryStatus | null>(null);
    const [readNotes, setReadNotes] = useKeptState<LibraryReadNotes | null>(
        'upload.rekordbox.readNotes',
        null,
    );
    const pickedLibraryFolder = useRekordboxLibraryFolder();
    const setPickedLibraryFolder = useSetRekordboxLibraryFolder();
    const [playlists, setPlaylists] = useKeptState<PlaylistPreview[]>(
        'upload.rekordbox.playlists',
        [],
    );
    const {
        selectAll,
        selected: selectedPlaylists,
        selectNone: handleSelectNone,
        setSelected: setSelectedPlaylists,
        toggle: handleTogglePlaylist,
    } = useSelection('upload.rekordbox.selected');
    const [metadataOnly, setMetadataOnly] = useKeptState('upload.rekordbox.metadataOnly', false);
    const [localError, setLocalError] = useKeptState<null | string>('upload.rekordbox.error', null);

    const reading = useKeptAttempt('upload.rekordbox.read');

    const step = localStep;
    const error = localError;

    const pymixArgs = currentServer
        ? {
              pymixUrl: urlConfig.pymix,
              serverId: currentServer.id,
              username: currentServer.username,
          }
        : null;

    // Is there a Rekordbox library on this machine, and will the server give us the
    // key to read it? Either answer being no shows today's XML screen and nothing
    // else: no key is the server switching library reads off, not an error (#347).
    const refreshLibraryStatus = useCallback(
        async (picked: null | string) => {
            if (!ipc || !pymixArgs) return;
            try {
                const status: LibraryStatus = await ipc.invoke('sync:rekordbox-library-status', {
                    ...pymixArgs,
                    picked,
                });
                setLibraryStatus(status);
            } catch {
                setLibraryStatus({ available: false, path: null });
            }
        },
        // pymixArgs is rebuilt every render; its parts are what matter.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [currentServer?.id, currentServer?.username],
    );

    useEffect(() => {
        refreshLibraryStatus(pickedLibraryFolder);
    }, [pickedLibraryFolder, refreshLibraryStatus]);

    const libraryReady = !!(libraryStatus?.available && libraryStatus.path);

    const handleReadLibrary = useCallback(async () => {
        if (!ipc || !pymixArgs || !libraryStatus?.path) return;
        setLocalStep('parsing');
        setLocalError(null);
        setSource('library');
        const wanted = reading.begin();
        try {
            const read: LibraryReadNotes & { previews: PlaylistPreview[]; xmlPath: string } =
                await ipc.invoke('sync:read-rekordbox-library', {
                    ...pymixArgs,
                    libraryDir: libraryStatus.path,
                });
            if (!wanted()) return;
            setXmlPath(read.xmlPath);
            setPlaylists(read.previews);
            setReadNotes({
                skippedPlaylists: read.skippedPlaylists,
                skippedTracks: read.skippedTracks,
                warnings: read.warnings,
            });
            selectAll(read.previews.map((p) => playlistKey(p)));
            setLocalStep('preview');
        } catch (err: any) {
            if (!wanted()) return;
            const { code, text } = libraryError(
                String(err?.message || '').replace(
                    /^Error invoking remote method '[^']+': (Error: )?/,
                    '',
                ),
            );
            // The key went away between the status check and the read: the server has
            // switched library reads off. Fall back to the XML screen, as at mount.
            if (code === 'key-unavailable')
                setLibraryStatus((s) => (s ? { ...s, available: false } : s));
            setLocalError(
                `${text || 'Could not read your Rekordbox library'}. You can still upload an XML exported from Rekordbox (File → Export Collection in xml format).`,
            );
            setLocalStep('idle');
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [currentServer?.id, currentServer?.username, libraryStatus?.path, selectAll]);

    const handleChooseLibrary = useCallback(async () => {
        if (!ipc) return;
        try {
            const folder: null | string = await ipc.invoke('sync:select-rekordbox-library');
            if (!folder) return;
            setPickedLibraryFolder(folder);
            setLocalError(null);
        } catch (err: any) {
            setLocalError(
                String(err?.message || 'Failed to open that folder').replace(
                    /^Error invoking remote method '[^']+': (Error: )?/,
                    '',
                ),
            );
        }
    }, [setLocalError, setPickedLibraryFolder]);

    const handleSelectXml = useCallback(async () => {
        if (!ipc) return;
        let wanted = () => true;
        try {
            const filePath = await ipc.invoke('open-file-selector', {
                filters: [{ extensions: ['xml'], name: 'Rekordbox XML' }],
                title: 'Select Rekordbox XML',
            });

            if (!filePath) return;

            setXmlPath(filePath);
            setSource('xml');
            setReadNotes(null);
            setLocalStep('parsing');
            setLocalError(null);
            wanted = reading.begin();

            const previews: PlaylistPreview[] = await ipc.invoke(
                'sync:parse-rekordbox-xml',
                filePath,
            );
            if (!wanted()) return;
            setPlaylists(previews);
            selectAll(previews.map((p) => playlistKey(p)));
            setLocalStep('preview');
        } catch (err: any) {
            if (!wanted()) return;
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
    }, [
        reading,
        selectAll,
        setLocalError,
        setLocalStep,
        setPlaylists,
        setReadNotes,
        setSource,
        setXmlPath,
    ]);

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
                // Where the artwork step reads covers from (#376): the library this
                // screen found or the user picked.
                rekordboxLibraryDir: libraryStatus?.path ?? null,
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
    }, [
        currentServer,
        libraryStatus?.path,
        metadataOnly,
        playlists,
        selectedPlaylists,
        setLocalError,
        xmlPath,
    ]);

    const handleReset = useCallback(() => {
        reading.cancel();
        setLocalStep('idle');
        setXmlPath(null);
        setReadNotes(null);
        setPlaylists([]);
        setSelectedPlaylists(new Set());
        setLocalError(null);
        setMetadataOnly(false);
    }, [
        reading,
        setLocalError,
        setLocalStep,
        setMetadataOnly,
        setPlaylists,
        setReadNotes,
        setSelectedPlaylists,
        setXmlPath,
    ]);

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
                    libraryReady ? (
                        <Button
                            fullWidth
                            onClick={handleReadLibrary}
                            size="md"
                            tooltip={{
                                label: 'Read the playlists in your Rekordbox library. Nothing is uploaded until you choose what to send on the next screen.',
                                multiline: true,
                                openDelay: 300,
                                w: 300,
                            }}
                            variant="filled"
                        >
                            {t('page.sync.rekordbox.readLibrary', {
                                defaultValue: 'Read Library',
                                postProcess: 'titleCase',
                            })}
                        </Button>
                    ) : (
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
                    )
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
                        {libraryReady
                            ? t('page.sync.rekordbox.libraryDescription', {
                                  defaultValue:
                                      'Sub-box reads your Rekordbox library: your playlists and tracks, cue points, beat grids and all. No export needed.',
                              })
                            : t('page.sync.rekordbox.description', {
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

                {/* Which library is about to be read, as on the Serato screen: an
                    answer to confirm, found for the user, with its chooser behind the
                    cog. The XML picker stays, as the way in for anyone whose library
                    can't be read (#342). */}
                {libraryReady && (
                    <>
                        <PathText placeholder="" value={libraryStatus?.path ?? null} />
                        <Button
                            onClick={handleSelectXml}
                            size="xs"
                            style={{ alignSelf: 'flex-start' }}
                            variant="subtle"
                        >
                            {t('page.sync.rekordbox.useXmlInstead', {
                                defaultValue: 'Use an exported XML file instead',
                            })}
                        </Button>
                    </>
                )}
                <SyncFlowFill />

                <SyncSettingsModal
                    handlers={settingsHandlers}
                    opened={settingsOpened}
                    title="Upload Settings"
                >
                    {/* This device's own library folder (#219): an upload records each
                        track's path under it, for other devices to find it. */}
                    <LibraryRootSetting />
                    {/* Only where the server offers library reads; otherwise there is
                        nothing to choose a library for. */}
                    {libraryStatus?.available !== false && (
                        <DestinationPath
                            emptyLabel="No Rekordbox library found. Choose the folder that holds master.db"
                            label="Rekordbox Library"
                            onChoose={handleChooseLibrary}
                            path={libraryStatus?.path ?? null}
                            tooltip="The folder Rekordbox keeps its library in (master.db). Found for you in the usual place: Library/Pioneer/rekordbox in your home folder on a Mac, AppData\\Roaming\\Pioneer\\rekordbox on Windows."
                        />
                    )}
                </SyncSettingsModal>
            </SyncFlow>
        );
    }

    // ── Parsing ────────────────────────────────────────────────────────────
    if (step === 'parsing') {
        return (
            <SyncLoading
                label={
                    source === 'library'
                        ? t('page.sync.rekordbox.readingLibrary', {
                              defaultValue: 'Reading your Rekordbox library...',
                          })
                        : t('page.sync.rekordbox.parsing', {
                              defaultValue: 'Parsing Rekordbox XML...',
                          })
                }
                onCancel={handleReset}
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
                        {source === 'library'
                            ? `Your Rekordbox library (${libraryStatus?.path ?? ''})`
                            : xmlPath}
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

                {/* What reading the library left out, so it isn't a silent gap the
                    user finds later. Tracks with no file never reach the upload. */}
                {readNotes &&
                    (readNotes.skippedTracks.length > 0 ||
                        readNotes.skippedPlaylists.length > 0 ||
                        readNotes.warnings.length > 0) && (
                        <Text c="dimmed" size="xs">
                            {[
                                ...summariseSkipped(readNotes.skippedTracks, 'track'),
                                ...summariseSkipped(readNotes.skippedPlaylists, 'playlist'),
                                ...(readNotes.warnings.length
                                    ? [
                                          `${readNotes.warnings.length} cue${readNotes.warnings.length === 1 ? '' : 's'} or beat grid${readNotes.warnings.length === 1 ? '' : 's'} could not be read`,
                                      ]
                                    : []),
                            ].join(' · ')}
                            {' — left out.'}
                        </Text>
                    )}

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
