import isElectron from 'is-electron';
import { type ReactNode, useCallback, useEffect } from 'react';
import { useTranslation } from 'react-i18next';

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
import { startSeratoUpload } from '/@/renderer/features/sync/store/upload-run-store';
import {
    useCurrentServerWithCredential,
    useSeratoFolder,
    useSetSeratoFolder,
} from '/@/renderer/store';
import { Button } from '/@/shared/components/button/button';
import { Checkbox } from '/@/shared/components/checkbox/checkbox';
import { Text } from '/@/shared/components/text/text';
import { Tooltip } from '/@/shared/components/tooltip/tooltip';
import { useDisclosure } from '/@/shared/hooks/use-disclosure';

const ipc = isElectron() ? window.api.ipc : null;

interface CratePreview {
    files: string[];
    name: string;
    path: string[];
    trackCount: number;
    trackKeys: string[];
}

/** The screens before an upload starts. Once one does, its job page shows it (#119). */
type PreRunStep = 'idle' | 'parsing' | 'preview';

interface SyncSeratoProps {
    /**
     * The Rekordbox/Serato control, rendered on the first screen. Supplied by
     * `SyncUpload` rather than built here so both flows show the identical control in
     * the identical slot, and so switching it swaps this whole component out.
     */
    formatControl?: ReactNode;
}

function crateKey(crate: CratePreview): string {
    return [...crate.path, crate.name].join(' / ');
}

export const SyncSerato = ({ formatControl }: SyncSeratoProps) => {
    const { t } = useTranslation();
    const currentServer = useCurrentServerWithCredential();

    const [localStep, setLocalStep] = useKeptState<PreRunStep>('upload.serato.step', 'idle');
    // Persisted, so the folder found once is still there next session -- and is the
    // same value Download's crate writer uses.
    const seratoFolder = useSeratoFolder();
    const setSeratoFolder = useSetSeratoFolder();
    const [crates, setCrates] = useKeptState<CratePreview[]>('upload.serato.crates', []);
    const {
        selectAll,
        selected: selectedCrates,
        selectNone,
        setSelected: setSelectedCrates,
        toggle: handleToggleCrate,
    } = useSelection('upload.serato.selected');
    const [cratesOnly, setCratesOnly] = useKeptState('upload.serato.cratesOnly', false);
    const [localError, setLocalError] = useKeptState<null | string>('upload.serato.error', null);
    const [settingsOpened, settingsHandlers] = useDisclosure(false);

    const reading = useKeptAttempt('upload.serato.read');

    const step = localStep;
    const error = localError;

    const parseFolder = useCallback(
        async (folder: string) => {
            if (!ipc) return;
            setSeratoFolder(folder);
            setLocalStep('parsing');
            setLocalError(null);
            const wanted = reading.begin();
            try {
                const previews: CratePreview[] = await ipc.invoke(
                    'sync:parse-serato-crates',
                    folder,
                );
                if (!wanted()) return;
                if (previews.length === 0) {
                    setLocalError(
                        'No crates with tracks in them were found in that Serato library.',
                    );
                    setLocalStep('idle');
                    return;
                }
                setCrates(previews);
                selectAll(previews.map(crateKey));
                setLocalStep('preview');
            } catch (err: any) {
                if (!wanted()) return;
                // The remembered folder can have moved, been renamed, or be on a drive that
                // isn't plugged in. Electron would show main's own error, IPC prefix and all.
                const message: string = err?.message || 'Failed to read the Serato library';
                setLocalError(
                    message.includes('no SubCrates folder in')
                        ? "Can't find a _Serato_ folder there any more. It may have moved, been renamed, or be on a drive that isn't connected. Choose it again under the cog."
                        : message,
                );
                setLocalStep('idle');
            }
        },
        [reading, selectAll, setCrates, setLocalError, setLocalStep, setSeratoFolder],
    );

    // Offer the standard location straight away. Nearly every Serato user has their
    // library exactly there, and a preloaded folder turns the first screen from "go
    // find a hidden folder" into one button. Only when nothing is remembered: a user
    // who has already pointed us somewhere else must not be dragged back to the
    // default every time the screen mounts.
    useEffect(() => {
        if (!ipc || seratoFolder) return;
        ipc.invoke('sync:get-default-serato-folder')
            .then((folder: null | string) => {
                if (folder) setSeratoFolder(folder);
            })
            .catch(() => {
                // No default is not a problem — the user can still pick one.
            });
        // Mount-only: this is a fallback for an empty setting, not a reaction to it
        // changing. Re-running when the user picks a folder would be a no-op at best.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Choosing a folder and reading it are two things now, because the chooser
    // lives behind the cog and the read is the screen's one button. Picking a
    // folder in a settings modal and having the app immediately walk off into a
    // parse would be a modal that does something.
    const handleChooseFolder = useCallback(async () => {
        if (!ipc) return;
        try {
            const folder: null | string = await ipc.invoke('sync:select-serato-folder');
            if (!folder) return;
            setSeratoFolder(folder);
            setLocalError(null);
        } catch (err: any) {
            setLocalError(err?.message || 'Failed to open that folder');
        }
    }, [setLocalError, setSeratoFolder]);

    const handleReadLibrary = useCallback(async () => {
        if (seratoFolder) await parseFolder(seratoFolder);
    }, [parseFolder, seratoFolder]);

    const handleSelectAll = useCallback(() => selectAll(crates.map(crateKey)), [crates, selectAll]);

    const handleUpload = useCallback(() => {
        if (!seratoFolder || !currentServer) return;
        setLocalError(null);
        startSeratoUpload(
            {
                crateKeys: crates
                    .filter((c) => selectedCrates.has(crateKey(c)))
                    .map((c) => [...c.path, c.name]),
                cratesOnly,
                seratoFolder,
            },
            currentServer,
        );
    }, [crates, cratesOnly, currentServer, selectedCrates, seratoFolder, setLocalError]);

    const handleReset = useCallback(() => {
        reading.cancel();
        setLocalStep('idle');
        setCrates([]);
        setSelectedCrates(new Set());
        setLocalError(null);
        setCratesOnly(false);
    }, [reading, setCrates, setCratesOnly, setLocalError, setLocalStep, setSelectedCrates]);

    // A track can sit in several crates; count it once, the way the upload will.
    const totalSelectedTracks = new Set(
        crates.filter((c) => selectedCrates.has(crateKey(c))).flatMap((c) => c.trackKeys),
    ).size;

    // ── Idle: pick the library ─────────────────────────────────────────────
    if (step === 'idle') {
        return (
            // Titled, top-left, one full-width button at the bottom: the same page
            // as the Rekordbox screen beside it and the Download screens it leads to.
            // The folder chooser is behind the cog: it is set once and then right
            // forever, and as a second full-width button under the first it read as
            // half the screen's purpose.
            <SyncFlow
                error={error}
                footer={
                    <Button
                        disabled={!seratoFolder}
                        fullWidth
                        onClick={handleReadLibrary}
                        size="md"
                        tooltip={{
                            label: seratoFolder
                                ? 'Read the crates in this Serato library. Nothing is uploaded until you choose what to send on the next screen.'
                                : 'Choose your _Serato_ folder under the cog first.',
                            multiline: true,
                            openDelay: 300,
                            w: 300,
                        }}
                        variant="filled"
                    >
                        {t('page.sync.serato.readLibrary', {
                            defaultValue: 'Read Library',
                            postProcess: 'titleCase',
                        })}
                    </Button>
                }
                headerAction={<SyncSettingsButton onClick={settingsHandlers.open} />}
                subtitle={
                    <Text c="dimmed" size="sm">
                        {t('page.sync.serato.description', {
                            defaultValue:
                                'Sub-box reads the crates in your Serato library: your playlists and tracks, hot cues and all.',
                        })}
                    </Text>
                }
                title={t('page.sync.serato.title', {
                    defaultValue: 'Sync from Serato',
                    postProcess: 'titleCase',
                })}
            >
                {formatControl}

                {/* The path stays on the screen even though its chooser doesn't.
                    Which library is about to be read is the one thing the user has
                    to be able to check before clicking, and the default is found for
                    them. So it is an answer to confirm, not a setting to go open. */}
                <PathText
                    placeholder="No Serato library found. Choose your _Serato_ folder under the cog"
                    value={seratoFolder}
                />

                {/* A condition on reading the library, so it sits by the button it
                    applies to rather than in the line that explains the screen. */}
                <Text c="dimmed" size="xs">
                    {t('page.sync.serato.quitFirst', {
                        defaultValue:
                            'Quit Serato first. It rewrites its crate files when it closes.',
                    })}
                </Text>

                <SyncFlowFill />

                <SyncSettingsModal
                    handlers={settingsHandlers}
                    opened={settingsOpened}
                    title="Upload Settings"
                >
                    {/* This device's own library folder (#219): an upload records each
                        track's path under it, for other devices to find it. */}
                    <LibraryRootSetting />
                    <DestinationPath
                        emptyLabel="No _Serato_ folder found. Choose one to read your crates"
                        label="Serato Folder"
                        onChoose={handleChooseFolder}
                        path={seratoFolder}
                        tooltip="The _Serato_ folder your crates are read from. Normally inside your Music folder; if your library lives on an external drive, it is at the top level of that drive."
                    />
                </SyncSettingsModal>
            </SyncFlow>
        );
    }

    // ── Parsing ────────────────────────────────────────────────────────────
    if (step === 'parsing') {
        return (
            <SyncLoading
                label={t('page.sync.serato.parsing', { defaultValue: 'Reading your crates...' })}
                onCancel={handleReset}
            />
        );
    }

    // ── Preview: crate selection ───────────────────────────────────────────
    if (step === 'preview') {
        return (
            <SyncFlow
                error={error}
                footer={
                    <Button
                        disabled={selectedCrates.size === 0}
                        fullWidth
                        onClick={handleUpload}
                        size="md"
                        style={{ flexShrink: 0 }}
                        tooltip={{
                            label: cratesOnly
                                ? 'Recreate the selected crates as playlists using tracks already in your library.'
                                : 'Upload the tracks in the selected crates that are not in your library yet, then recreate the crates as playlists.',
                            multiline: true,
                            openDelay: 300,
                            w: 300,
                        }}
                        variant="filled"
                    >
                        {/* One word in both modes, like the Rekordbox flow beside it. */}
                        {t('page.sync.serato.upload', {
                            defaultValue: 'Upload',
                            postProcess: 'titleCase',
                        })}
                    </Button>
                }
                onBack={handleReset}
                subtitle={
                    <Text c="dimmed" size="sm">
                        {seratoFolder}
                    </Text>
                }
                title={t('page.sync.serato.previewTitle', {
                    defaultValue: 'Preview Changes',
                    postProcess: 'titleCase',
                })}
            >
                <SyncSummary
                    items={[
                        { label: `${crates.length} ${crates.length === 1 ? 'crate' : 'crates'}` },
                        { label: `${selectedCrates.size} selected` },
                        { label: `${totalSelectedTracks} tracks` },
                    ]}
                />

                <SelectableList
                    items={crates.map((crate) => ({
                        detail: `${crate.trackCount} ${crate.trackCount === 1 ? 'track' : 'tracks'}`,
                        id: crateKey(crate),
                        label: crate.name,
                        prefix: crate.path.length > 0 ? `${crate.path.join(' / ')} / ` : undefined,
                    }))}
                    onSelectAll={handleSelectAll}
                    onSelectNone={selectNone}
                    onToggle={handleToggleCrate}
                    options={
                        <Tooltip
                            label="Rebuild the playlists from your crates without uploading any audio. Tracks you don't already have are left out."
                            multiline
                            openDelay={300}
                            position="right"
                            w={300}
                        >
                            <span style={{ width: 'fit-content' }}>
                                <Checkbox
                                    checked={cratesOnly}
                                    label="Playlists only (no track uploads)"
                                    onChange={(e) => setCratesOnly(e.currentTarget.checked)}
                                />
                            </span>
                        </Tooltip>
                    }
                    selected={selectedCrates}
                />
            </SyncFlow>
        );
    }

    // Once an upload starts, its job's page shows it (upload-job-page.tsx, #119).
    return null;
};
