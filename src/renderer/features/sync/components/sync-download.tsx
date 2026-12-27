import { useSuspenseQuery } from '@tanstack/react-query';
import isElectron from 'is-electron';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { z } from 'zod';

import { PymixController } from '/@/renderer/api/pymix/pymix-controller';
import { urlConfig } from '/@/renderer/config/url-config';
import {
    formatPlaylistPath,
    usePlaylistPlaces,
} from '/@/renderer/features/playlist-tree/hooks/use-playlist-places';
import { playlistsQueries } from '/@/renderer/features/playlists/api/playlists-api';
import {
    DestinationPath,
    formatBytes,
    formatDuration,
    FormatSelect,
    LibraryRootSetting,
    type LibraryRootStatus,
    RekordboxImportSteps,
    SelectableList,
    SeratoOverwriteOptions,
    SeratoWriteSummary,
    SyncCenteredState,
    SyncFlow,
    SyncLoading,
    SyncProgress,
    SyncResult,
    SyncSettingsButton,
    SyncSettingsModal,
    SyncSummary,
    TrackList,
    useSelection,
    useSeratoCrates,
    usesTracksInPlace,
    xmlOnlyMissingCount,
} from '/@/renderer/features/sync/components/shared';
import {
    type DriveMissingSplit,
    splitDriveMissing,
} from '/@/renderer/features/sync/components/shared/drive-compare';
import {
    clearDownloadRun,
    type DownloadProgress,
    ipcErrorMessage,
    startDownloadRun,
    useDownloadRun,
} from '/@/renderer/features/sync/store/download-run-store';
import {
    type DownloadStep,
    useDownloadStep,
    useKeptAttempt,
    useKeptState,
} from '/@/renderer/features/sync/store/kept-state';
import {
    type LibraryFormat,
    useAppStoreActions,
    useCurrentServerId,
    useCurrentServerWithCredential,
    useLibraryFormat,
    useSetLibraryFormat,
} from '/@/renderer/store';
import { pymixType } from '/@/shared/api/pymix/pymix-types';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Badge } from '/@/shared/components/badge/badge';
import { Button } from '/@/shared/components/button/button';
import { Checkbox } from '/@/shared/components/checkbox/checkbox';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { Modal } from '/@/shared/components/modal/modal';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Stack } from '/@/shared/components/stack/stack';
import { TextInput } from '/@/shared/components/text-input/text-input';
import { TextTitle } from '/@/shared/components/text-title/text-title';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';
import { Tooltip } from '/@/shared/components/tooltip/tooltip';
import { useDisclosure } from '/@/shared/hooks/use-disclosure';
import { Playlist, PlaylistListSort, SortOrder } from '/@/shared/types/domain-types';

const ipc = isElectron() ? window.api.ipc : null;
const localSettings = isElectron() ? window.api.localSettings : null;

/** Mirrors InPlaceResult in main/features/core/sync/in-place.ts. */
interface InPlacePlan {
    libraryRoot: LibraryRootStatus | null;
    // Absent from a main process before #222.
    moved?: Array<{ rootRelativePath: string; subboxId: string }>;
    tracks: LocalTrack[];
}

/** localSettings key holding the user-chosen folder for downloaded Rekordbox XML. */
const XML_DIRECTORY_KEY = 'rekordbox_xml_directory';

// The web build can't ask the OS where a download landed or where the user later
// extracts it — no browser exposes that path to a page (same reason Sync -> Upload
// (Rekordbox) is desktop-only). The Rekordbox XML's track Locations are only useful
// if they match wherever the user actually unzips music.zip, so ask them and persist
// the answer in localStorage (there's no window.api.localSettings on web) rather than
// silently sending pymix an empty user_root, which produced an XML that looked fine
// but couldn't resolve a single track (see laker-93/pymix#66 follow-up).
const WEB_EXTRACT_PATH_KEY = 'sync_web_extract_path';

/**
 * The folder the export zip nests every track under. The zip's only top-level
 * entry, so extracting it into <folder> puts the tracks at <folder>/music/... —
 * which is what the XML's user_root has to be, not <folder> itself.
 *
 * Desktop gets this right for free: it sends getMusicPath() (= appPath/music) and
 * unzips into appPath. On web all we're told is the extraction folder, so the
 * `music` segment has to be added here — omitting it was the original bug, and it
 * fails silently, producing an XML whose every Location is one level too shallow.
 */
const ZIP_MUSIC_DIR = 'music';

/**
 * Turn the folder the user says they'll extract music.zip into, into the folder
 * the tracks will actually be in.
 *
 * Deliberately does NOT skip appending when the path already ends in `music` —
 * a user whose extraction folder is genuinely named `music` would then get a
 * wrong answer with no way to override it. The UI shows the resulting path
 * instead, so a mismatch is visible before the download.
 */
const musicRootFromExtractPath = (extractPath: string): string => {
    const trimmed = extractPath.trim();
    if (trimmed.length === 0) return '';
    // Windows paths use \, everything else /. Take the cue from what was typed;
    // a bare "C:" gets \ too, since a drive letter is only ever Windows.
    const separator = trimmed.includes('\\') || /^[a-z]:$/i.test(trimmed) ? '\\' : '/';
    return `${trimmed.replace(/[/\\]+$/, '')}${separator}${ZIP_MUSIC_DIR}`;
};

/**
 * The selected playlists against a drive the user asked to check (#314): a USB
 * they load in the DJ software, say. Only ever read. Nothing is written to it.
 */
interface DriveCheck {
    // Tracks found on the drive, by the plan's own count.
    onDrive: number;
    path: string;
    // The tracks missing from the drive, split by whether this computer has them.
    split: DriveMissingSplit<MissingTrack>;
}

type MissingTrack = SyncPlanResponse['tracks']['missing'][number];

const DOWNLOAD_PHASE_LABELS: Record<DownloadProgress['phase'], string> = {
    collect: 'Gathering your playlists...',
    manifest: 'Listing the tracks to download...',
    tracks: 'Downloading tracks...',
    xml: 'Building your Rekordbox XML...',
};

/** The server's counts mean something to a user in one phase: the others go from nothing to
 *  done in one step, and "0 / 1" for half a minute looked stuck (#333). */
const preparingDetail = (p: DownloadProgress) =>
    p.phase === 'collect' && p.nTotal > 0
        ? `${p.nDone} of ${p.nTotal} playlists`
        : 'A big library can take a few minutes to prepare.';

type SyncPlanResponse = z.infer<typeof pymixType._response.syncPlan>;

// The web build has no filesystem access, so a download has to happen inside the
// browser: fetch the file through pymix (which streams it back using the caller's
// own pymix session — see issue #66, where fetching straight from filebrowser
// required a filebrowser credential the `demo` account doesn't have for
// demoadmin's files) as a blob, then trigger the save from an object URL instead
// of the raw URL (a plain <a href> to a cross-origin URL can't carry the session
// cookie needed to authenticate the request).
const downloadFileFromPymix = async (
    pymixBaseUrl: string,
    filename: string,
    onProgress: (bytesDone: number, bytesTotal: number | undefined) => void,
): Promise<void> => {
    const blob = (await PymixController.downloadFile({
        baseUrl: pymixBaseUrl,
        filename,
        onProgress,
        responseType: 'blob',
    })) as Blob;

    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(objectUrl);
};

/**
 * The name of the single file to fetch from pymix.
 *
 * pymix says which file it prepared; the zipPath fallback is for a server that
 * predates it, whose zipPath omits the .zip the file on disk actually has.
 */
const resolveDownloadFilename = (
    downloadFilename: null | string | undefined,
    zipPath: null | string | undefined,
): string => {
    if (downloadFilename) return downloadFilename;
    if (zipPath) return `${zipPath.split('/').pop()}.zip`;
    throw new Error('Sync did not return a file to download');
};

type LocalTrack = {
    album?: string;
    // Set on a track in the app's own music folder: where it is (pymix#261).
    appLocation?: string;
    artist: string;
    fileExtension?: string;
    fromTag: boolean;
    subboxId?: string;
    title: string;
    // Set only on a track found where the user uploaded it from (#214).
    userLocation?: string;
};

export const SyncDownload = () => {
    const serverId = useCurrentServerId();
    const server = useCurrentServerWithCredential();

    // What comes before a run is kept too, so leaving this screen loses nothing (#331).
    const [step, setStep] = useDownloadStep();
    const {
        selectAll,
        selected: tickedPlaylists,
        selectNone: handleSelectNone,
        toggle: handleTogglePlaylist,
    } = useSelection('download.selected');
    const planning = useKeptAttempt('download.plan');
    const [plan, setPlan] = useKeptState<null | SyncPlanResponse>('download.plan', null);
    const [error, setError] = useKeptState<null | string>('download.error', null);
    // No 'conflicts' tab: pymix initialises tracks.conflicts as an empty list and
    // never appends to it, so it could only ever render "No conflicts found."
    const [activeTab, setActiveTab] = useKeptState<'drive' | 'existing' | 'metadata' | 'missing'>(
        'download.activeTab',
        'missing',
    );
    // A drive to compare the playlists with as well (#314), chosen per visit: it is
    // whichever USB is plugged in today, not a setting. Desktop only.
    const [drivePath, setDrivePath] = useKeptState<null | string>('download.drivePath', null);
    const [driveCheck, setDriveCheck] = useKeptState<DriveCheck | null>(
        'download.driveCheck',
        null,
    );
    // The drive's tracks, kept for the replans a format change or "Download anyway"
    // triggers, so they don't walk the whole drive again. Dropped on Back.
    const driveScan = useRef<null | { path: string; tracks: LocalTrack[] }>(null);
    const [downloadResult, setDownloadResult] = useKeptState<null | {
        musicPath?: string;
        tracksExported: number;
        tracksInPlace?: number;
        warnings?: string;
        xmlPath?: string;
    }>('download.downloadResult', null);
    // Web: how much of the zip has arrived. Null until pymix has made it.
    const [webReceived, setWebReceived] = useKeptState<null | { done: number; total?: number }>(
        'download.webReceived',
        null,
    );
    // Free space where tracks land, so the preview can say a download won't fit
    // before it starts. Desktop only; null when unknown.
    const [freeSpace, setFreeSpace] = useState<null | number>(null);
    const [spaceChecks, setSpaceChecks] = useState(0);
    // "Download anyway" on a plan that doesn't fit: that plan only (#332).
    const [startAnyway, setStartAnyway] = useState<null | SyncPlanResponse>(null);
    // How many of the plan's tracks were found where the user uploaded them from,
    // and whether the plan was made counting them (#214).
    const [plannedInPlace, setPlannedInPlace] = useKeptState<null | {
        count: number;
        ignoreRoot: boolean;
        libraryRoot: LibraryRootStatus | null;
        // Of `count`, those found only by name at a new place under the root (#222).
        moved: number;
        used: boolean;
    }>('download.plannedInPlace', null);
    // "Download anyway": the user chose to go ahead without an unavailable library
    // root, so the tracks it would have covered download as before (#220).
    const [ignoreLibraryRoot, setIgnoreLibraryRoot] = useKeptState(
        'download.ignoreLibraryRoot',
        false,
    );
    // Which format this export is for. Remembered across sessions, per direction,
    // so a DJ is never asked twice for something that is close to an identity
    // property. Falls back to Rekordbox only if the store somehow holds nothing.
    const storedFormat = useLibraryFormat('download');
    const setLibraryFormat = useSetLibraryFormat();
    // Web can never write crates, so it is pinned to Rekordbox regardless of what
    // is stored. Not belt-and-braces: the control disables the Serato segment, but
    // the *stored* value outlives the build it was chosen in, and a web session
    // that inherited 'serato' would send pymix a download with neither tracks nor
    // XML in it and be refused for a reason no screen could explain.
    const format: LibraryFormat = isElectron() ? (storedFormat ?? 'rekordbox') : 'rekordbox';
    // The §2.4 exception: the radio makes XML and crates exclusive, but writing
    // both in one pass is a real capability and nothing here should lose it. A
    // checkbox for the exception, a radio for the decision.
    const [alsoWriteSeratoCrates, setAlsoWriteSeratoCrates] = useKeptState(
        'download.alsoWriteSeratoCrates',
        false,
    );
    // The folder, the picker, the write and its result. The folder itself is one
    // persisted setting, so the user browses for their _Serato_ library once.
    const {
        reset: resetSeratoResult,
        result: seratoResult,
        selectFolder: handleSelectSeratoFolder,
        seratoFolder,
        writeCrates,
    } = useSeratoCrates();
    // What the export contains, not which format it is in: the audio as well as the
    // playlist file, or the playlist file on its own. "I already have these tracks,
    // just give me the XML" is a common enough workflow to stay on the primary
    // column rather than move into an options disclosure.
    const [includeTracks, setIncludeTracks] = useKeptState('download.includeTracks', true);

    // The two flags the rest of this component still works in. Derived rather than
    // stored: they are two views of one question now, and keeping them as separate
    // state is how they drifted into being askable independently in the first place.
    const includeRekordboxXml = format === 'rekordbox';
    const includeSeratoCrates = format === 'serato' || alsoWriteSeratoCrates;
    // A track still where the user uploaded it from is used there, not downloaded,
    // and the XML points at it (#214).
    const useTracksInPlace = usesTracksInPlace({
        electron: isElectron(),
        includeRekordboxXml,
        includeSeratoCrates,
    });
    const [xmlHelpOpened, xmlHelpHandlers] = useDisclosure(false);
    const [rekordboxHelpOpened, rekordboxHelpHandlers] = useDisclosure(false);
    // Everything that changes what Download does, behind the cog. On screen they
    // were four labelled controls and four lines of prose above a track list that
    // is the actual reason anyone opens this screen.
    const [settingsOpened, settingsHandlers] = useDisclosure(false);
    // The folder the Rekordbox XML is saved to. `xmlDir` is the user's override
    // (persisted in localSettings); `defaultXmlDir` is where it lands otherwise.
    const [xmlDir, setXmlDir] = useState<null | string>(null);
    const [defaultXmlDir, setDefaultXmlDir] = useState<null | string>(null);
    // Web only: where the user says they'll extract music.zip, sent as the Rekordbox
    // XML's user_root so its track Locations point somewhere real.
    const [webExtractPath, setWebExtractPath] = useState('');
    // Asked for on the preview itself the first time, then under the cog (#408).
    const [askExtractPath, setAskExtractPath] = useKeptState('download.askExtractPath', false);

    // Load the persisted XML directory and the default fallback on mount (desktop only).
    useEffect(() => {
        if (!localSettings || !ipc) return;
        localSettings.get(XML_DIRECTORY_KEY).then((dir) => {
            if (typeof dir === 'string' && dir.length > 0) setXmlDir(dir);
        });
        ipc.invoke('sync:get-default-xml-directory').then((dir) => {
            if (typeof dir === 'string') setDefaultXmlDir(dir);
        });
    }, []);

    // Load the persisted extraction path on mount (web only).
    useEffect(() => {
        if (isElectron()) return;
        const saved = localStorage.getItem(WEB_EXTRACT_PATH_KEY);
        if (saved) setWebExtractPath(saved);
    }, []);

    const handleWebExtractPathChange = useCallback(
        (value: string) => {
            setWebExtractPath(value);
            localStorage.setItem(WEB_EXTRACT_PATH_KEY, value);
            // Emptied under the cog: nothing can be downloaded, so ask on the preview again.
            if (value.trim().length === 0) setAskExtractPath(true);
        },
        [setAskExtractPath],
    );

    const handleSelectXmlDirectory = useCallback(async () => {
        if (!ipc || !localSettings) return;
        const dir = await ipc.invoke('sync:select-xml-directory');
        if (dir) {
            setXmlDir(dir);
            localSettings.set(XML_DIRECTORY_KEY, dir);
        }
    }, []);

    const handleResetXmlDirectory = useCallback(() => {
        if (!localSettings) return;
        setXmlDir(null);
        localSettings.set(XML_DIRECTORY_KEY, '');
    }, []);

    // A desktop download runs on after this screen is left, so its progress and
    // result live in a store, not here (subbox-app#328). The web download is one
    // browser file and stays in this component.
    const downloadRun = useDownloadRun(serverId ?? undefined);
    const shownResult = downloadRun?.result ?? downloadResult;
    const shownMusicPath = shownResult?.musicPath;
    const shownXmlPath = shownResult?.xmlPath;

    const handleOpenMusicFolder = useCallback(() => {
        if (!ipc || !shownMusicPath) return;
        ipc.invoke('sync:open-folder', shownMusicPath);
    }, [shownMusicPath]);

    const handleRevealXml = useCallback(() => {
        if (!ipc || !shownXmlPath) return;
        ipc.invoke('sync:reveal-file', shownXmlPath);
    }, [shownXmlPath]);

    const getLocalTracks = useCallback(async (): Promise<LocalTrack[]> => {
        if (!isElectron()) return [];
        try {
            return (await window.api.ipc.invoke('sync:get-local-tracks')) as LocalTrack[];
        } catch {
            return [];
        }
    }, []);

    // Best effort: a failure here means nothing is found in place, which is today's
    // download.
    const getInPlaceTracks = useCallback(
        async (playlistIds: string[], ignoreRoot: boolean): Promise<InPlacePlan> => {
            try {
                return (await window.api.ipc.invoke('sync:find-in-place-tracks', {
                    ignoreLibraryRoot: ignoreRoot,
                    playlistIds,
                    pymixUrl: urlConfig.pymix,
                    serverId: serverId ?? undefined,
                    username: server.username,
                })) as InPlacePlan;
            } catch {
                return { libraryRoot: null, moved: [], tracks: [] };
            }
        },
        [server.username, serverId],
    );

    const handleSelectDrive = useCallback(async () => {
        if (!ipc) return;
        const selected = (await ipc.invoke('sync:select-external-drive')) as null | string;
        if (selected) setDrivePath(selected);
    }, [setDrivePath]);

    const scanDrive = useCallback(async (dir: string): Promise<LocalTrack[]> => {
        if (driveScan.current?.path === dir) return driveScan.current.tracks;
        const tracks = (await window.api.ipc.invoke(
            'sync:scan-external-drive',
            dir,
        )) as LocalTrack[];
        driveScan.current = { path: dir, tracks };
        return tracks;
    }, []);

    const playlistQuery = useSuspenseQuery(
        playlistsQueries.list({
            query: {
                sortBy: PlaylistListSort.NAME,
                sortOrder: SortOrder.ASC,
                startIndex: 0,
            },
            serverId: serverId || '',
        }),
    );

    const playlistPlaces = usePlaylistPlaces();
    const { setAppMode } = useAppStoreActions();
    const playlists: Playlist[] = useMemo(
        () => playlistQuery.data?.items ?? [],
        [playlistQuery.data?.items],
    );

    // A selection is kept while the user is in the library, where a playlist can be deleted.
    const selectedPlaylists = useMemo(
        () => new Set(playlists.map((p) => p.id).filter((id) => tickedPlaylists.has(id))),
        [playlists, tickedPlaylists],
    );

    const handleSelectAll = useCallback(
        () => selectAll(playlists.map((p) => p.id)),
        [playlists, selectAll],
    );

    const handleGetPlan = useCallback(async () => {
        if (selectedPlaylists.size === 0) return;

        setStep('planning');
        setError(null);
        setAskExtractPath(!isElectron() && webExtractPath.trim().length === 0);
        const wanted = planning.begin();

        const planAgainst = (localTracks: LocalTrack[], includeMetadata: boolean) =>
            PymixController.syncPlan({
                baseUrl: urlConfig.pymix,
                body: {
                    direction: 'download',
                    localTracks,
                    options: {
                        fuzzyMatch: true,
                        includeMetadata,
                    },
                    playlists: Array.from(selectedPlaylists).map((id) => ({
                        id,
                        source: 'subbox',
                    })),
                },
            }) as Promise<SyncPlanResponse>;

        try {
            // The drive is planned on its own, alongside: the same playlists against
            // what is on it rather than what is here (#314). It changes nothing about
            // what is downloaded. That is still only what this computer lacks.
            // Settled here, not left to reject before the await below reaches it.
            const drivePlan =
                drivePath && isElectron()
                    ? scanDrive(drivePath)
                          .then((tracks) => planAgainst(tracks, false))
                          .then(
                              (onDrive) => ({ onDrive }),
                              (err: any) => ({ err }),
                          )
                    : null;

            const inPlace = useTracksInPlace
                ? await getInPlaceTracks(Array.from(selectedPlaylists), ignoreLibraryRoot)
                : { libraryRoot: null, moved: [], tracks: [] };
            const inPlaceTracks = inPlace.tracks;
            const localTracks = [...(await getLocalTracks()), ...inPlaceTracks];

            const [result, driveResult] = await Promise.all([
                planAgainst(localTracks, true),
                drivePlan,
            ]);
            if (!wanted()) return;
            if (driveResult && 'err' in driveResult) {
                throw new Error(
                    `Couldn't check the drive: ${driveResult.err?.message || driveResult.err}`,
                );
            }
            const onDrive = driveResult?.onDrive;

            setPlan(result);
            setDriveCheck(
                drivePath && onDrive
                    ? {
                          onDrive: onDrive.tracks.existing.length,
                          path: drivePath,
                          split: splitDriveMissing(onDrive.tracks.missing, result.tracks.missing),
                      }
                    : null,
            );
            setPlannedInPlace({
                count: inPlaceTracks.length,
                ignoreRoot: ignoreLibraryRoot,
                libraryRoot: inPlace.libraryRoot,
                moved: inPlace.moved?.length ?? 0,
                used: useTracksInPlace,
            });
            setStep('preview');
        } catch (err: any) {
            if (!wanted()) return;
            setError(err?.message || 'Failed to get sync plan');
            setStep('select');
        }
    }, [
        drivePath,
        getInPlaceTracks,
        getLocalTracks,
        ignoreLibraryRoot,
        planning,
        scanDrive,
        selectedPlaylists,
        setAskExtractPath,
        setDriveCheck,
        setError,
        setPlan,
        setPlannedInPlace,
        setStep,
        useTracksInPlace,
        webExtractPath,
    ]);

    // The format is chosen on the preview, after the plan, and "Download anyway" is
    // too. A change to either changes which tracks are missing, so plan again.
    useEffect(() => {
        if (
            step === 'preview' &&
            plannedInPlace &&
            (plannedInPlace.used !== useTracksInPlace ||
                plannedInPlace.ignoreRoot !== ignoreLibraryRoot)
        ) {
            handleGetPlan();
        }
    }, [handleGetPlan, ignoreLibraryRoot, plannedInPlace, step, useTracksInPlace]);

    // An unavailable root blocks the download until the user connects it, changes or
    // clears it, or downloads anyway (#214 point 11). Never a silent fetch-everything.
    // Tracks an XML-only download can't point anywhere real: neither found where
    // they were uploaded from nor already in the music folder (#230). Said on the
    // preview and again when it's done, rather than left for Rekordbox to report.
    const xmlOnlyMissing = xmlOnlyMissingCount({
        electron: isElectron(),
        includeRekordboxXml,
        includeTracks,
        missing: plan?.tracks.missing ?? [],
    });
    const xmlOnlyMissingSentence = `${xmlOnlyMissing} ${
        xmlOnlyMissing === 1 ? "track isn't" : "tracks aren't"
    } on this computer. The XML lists ${xmlOnlyMissing === 1 ? 'it' : 'them'}, but Rekordbox will show ${
        xmlOnlyMissing === 1 ? 'it' : 'them'
    } as missing.`;

    const rootUnavailable =
        plannedInPlace?.used && plannedInPlace.libraryRoot?.status === 'unavailable'
            ? plannedInPlace.libraryRoot
            : null;

    // A root changed or cleared in the settings modal is only seen by a new plan.
    const [settingsWereOpen, setSettingsWereOpen] = useState(false);
    useEffect(() => {
        if (settingsOpened) {
            setSettingsWereOpen(true);
        } else if (settingsWereOpen) {
            setSettingsWereOpen(false);
            if (step === 'preview' && rootUnavailable) handleGetPlan();
        }
    }, [handleGetPlan, rootUnavailable, settingsOpened, settingsWereOpen, step]);

    const handleBack = useCallback(() => {
        planning.cancel();
        setStep('select');
        setPlan(null);
        setDriveCheck(null);
        // A new preview reads the drive again: the user may have just exported to it.
        driveScan.current = null;
        setActiveTab('missing');
        setPlannedInPlace(null);
        setIgnoreLibraryRoot(false);
        setError(null);
        setDownloadResult(null);
        resetSeratoResult();
        clearDownloadRun();
    }, [
        planning,
        resetSeratoResult,
        setActiveTab,
        setDownloadResult,
        setDriveCheck,
        setError,
        setIgnoreLibraryRoot,
        setPlan,
        setPlannedInPlace,
        setStep,
    ]);

    /** This screen's crate write: its own "should I" rule, its own playlist ids. */
    const writeSeratoCrates = useCallback(
        async (musicRoot: string) => {
            if (!includeSeratoCrates) return null;
            return writeCrates(Array.from(selectedPlaylists), musicRoot);
        },
        [includeSeratoCrates, selectedPlaylists, writeCrates],
    );

    // A failed run lands back where it can be retried: the preview, while this
    // screen still holds the plan, else the selection.
    const runError = downloadRun?.step === 'error' ? downloadRun.error : null;
    useEffect(() => {
        if (runError === null) return;
        setError(runError);
        setStep(plan ? 'preview' : 'select');
        clearDownloadRun();
    }, [plan, runError, setError, setStep]);

    useEffect(() => {
        if (step !== 'preview' || !isElectron() || !includeTracks) return;
        let current = true;
        window.api.ipc
            .invoke('sync:free-space')
            .then((free: null | number) => current && setFreeSpace(free))
            .catch(() => current && setFreeSpace(null));
        return () => {
            current = false;
        };
    }, [includeTracks, spaceChecks, step]);

    const handleCancelDownload = useCallback(() => {
        window.api.ipc.invoke('sync:cancel-download');
    }, []);

    const handleDownload = useCallback(async () => {
        setError(null);

        try {
            if (isElectron()) {
                // Hand the run to the store: it carries on, and is shown again,
                // if the user goes to the library meanwhile.
                setStep('preview');
                // Crates alone: nothing to fetch, so nothing is fetched. pymix
                // would reject a download with neither tracks nor XML in it, and
                // rightly — the crates are written from tracks already on disk.
                const fetchNothing = !includeTracks && !includeRekordboxXml;
                await startDownloadRun({
                    // Serato crates are written after the audio, and only after: a
                    // crate points at absolute paths, so writing one before the
                    // files are there produces a crate full of missing tracks.
                    afterAudio: writeSeratoCrates,
                    downloadArgs: fetchNothing
                        ? null
                        : {
                              filebrowserToken: server.fbToken ?? '',
                              filebrowserUrl: urlConfig.filebrowser,
                              ignoreLibraryRoot,
                              includeRekordboxXml,
                              includeTracks,
                              playlistIds: Array.from(selectedPlaylists),
                              pymixUrl: urlConfig.pymix,
                              rekordboxXmlDir: xmlDir ?? '',
                              // Let the main process silently re-login to filebrowser
                              // if its token has expired by the time the download runs.
                              serverId: serverId ?? undefined,
                              username: server.username,
                              useTracksInPlace,
                          },
                    includeRekordboxXml,
                    includeTracks,
                    serverId: serverId ?? '',
                });
            } else {
                setWebReceived(null);
                setStep('downloading');
                // Web: one file, whatever the user asked for — the tracks zip with
                // the Rekordbox XML inside it, or the XML on its own. It has to be
                // one: a browser only reliably saves a single download per user
                // gesture, and the second was being dropped with no error, which is
                // how the XML went missing from every web download (pymix#118).
                const result = await PymixController.syncPlaylists({
                    baseUrl: urlConfig.pymix,
                    body: {
                        direction: 'download',
                        includeRekordboxXml,
                        includeTracks,
                        localTracks: [],
                        options: {
                            fuzzyMatch: true,
                            includeMetadata: true,
                        },
                        playlists: Array.from(selectedPlaylists).map((id) => ({
                            id,
                            source: 'subbox',
                        })),
                        // Only the zip nests tracks under music/. A metadata-only
                        // download ships no audio, so the path the user gave is
                        // already where their tracks are — appending would break it.
                        user_root: includeTracks
                            ? musicRootFromExtractPath(webExtractPath)
                            : webExtractPath.trim(),
                    },
                });

                if (!result.success) {
                    throw new Error(result.reason || 'Sync failed');
                }

                // A server that predates this ignores what we asked for and just
                // zips tracks, so say so rather than handing over a zip that's
                // missing the XML the user asked for (which is the bug this fixes).
                //
                // This used to add "or untick Include Rekordbox XML to download the
                // tracks alone". There is no such tick box now: on web the format is
                // pinned to Rekordbox, so every web download carries the XML. That
                // costs the tracks-without-XML case, which is a real if narrow loss
                // -- see the note in the commit. Updating pymix is the actual fix
                // either way; the untick was only ever a way round a stale server.
                if (includeRekordboxXml && !result.xmlIncluded) {
                    throw new Error(
                        'This server is too old to include the Rekordbox XML in the download. Update pymix and try again.',
                    );
                }

                await downloadFileFromPymix(
                    urlConfig.pymix,
                    resolveDownloadFilename(result.downloadFilename, result.zipPath),
                    (done, total) => setWebReceived({ done, total }),
                );

                setDownloadResult({ tracksExported: result.nTracksExported });
                setStep('done');
            }
        } catch (err: unknown) {
            const message = ipcErrorMessage(err) || 'Download failed';
            toast.error({ message });
            setError(message);
            setStep('preview');
        }
    }, [
        ignoreLibraryRoot,
        includeRekordboxXml,
        includeTracks,
        selectedPlaylists,
        server.fbToken,
        server.username,
        serverId,
        setDownloadResult,
        setError,
        setStep,
        setWebReceived,
        useTracksInPlace,
        webExtractPath,
        writeSeratoCrates,
        xmlDir,
    ]);

    // ── Select playlists ───────────────────────────────────────────────────
    // A run in the store outranks this screen's own step: coming back to Download
    // mid-run, or after it, shows the run rather than a fresh selection.
    const view: DownloadStep =
        downloadRun?.step === 'downloading'
            ? 'downloading'
            : downloadRun?.step === 'done'
              ? 'done'
              : step;

    if (view === 'select') {
        // Somebody who added a folder of files has none: an empty list, with the button below
        // it switched off, didn't say so.
        if (playlists.length === 0) {
            return (
                <SyncCenteredState>
                    <Icon icon="playlist" size="xl" />
                    <Text fw={600} ta="center">
                        No playlists yet
                    </Text>
                    <Text c="dimmed" size="sm" ta="center">
                        You download by playlist. Put the tracks you want in one, then choose it
                        here. For a single track, right-click it in your library and choose
                        Download.
                    </Text>
                    <Button onClick={() => setAppMode('library')} size="sm" variant="filled">
                        Go to your library
                    </Button>
                </SyncCenteredState>
            );
        }

        const totalSelectedTracks = playlists
            .filter((p) => selectedPlaylists.has(p.id))
            .reduce((sum, p) => sum + (p.songCount ?? 0), 0);

        return (
            <Stack gap="md" p="xl" style={{ height: '100%', overflow: 'auto' }}>
                <Group gap="xs">
                    <TextTitle order={3}>Download Playlists</TextTitle>
                    <ActionIcon
                        aria-label="Help"
                        icon="info"
                        iconProps={{ size: 'md' }}
                        onClick={rekordboxHelpHandlers.open}
                        size="sm"
                        tooltip={{ label: 'How to sync from Sub-box to Rekordbox' }}
                        variant="subtle"
                    />
                </Group>

                {error && (
                    <Text c="red" size="sm">
                        {error}
                    </Text>
                )}

                <Modal
                    handlers={rekordboxHelpHandlers}
                    opened={rekordboxHelpOpened}
                    size="lg"
                    title="Syncing from Sub-box to Rekordbox"
                >
                    <Stack gap="lg">
                        <Text size="sm">
                            Move your Sub-box playlists back into Rekordbox by downloading the
                            tracks with a Rekordbox XML, then importing that XML into your
                            collection.
                        </Text>
                        <Stack gap="md">
                            <Stack gap="xs">
                                <TextTitle order={5}>1. Select your playlists</TextTitle>
                                <Text size="sm">
                                    Tick the playlists from your Sub-box cloud library that you want
                                    to bring into Rekordbox, then click Preview Download to see the
                                    plan.
                                </Text>
                            </Stack>
                            <Stack gap="xs">
                                <TextTitle order={5}>2. Download with the Rekordbox XML</TextTitle>
                                <Text size="sm">
                                    {isElectron()
                                        ? 'On the preview screen, set Format to Rekordbox and click Download. The tracks go to your music folder and the .xml to your XML folder. Already have the tracks? Set Include to "XML only" under the cog.'
                                        : `On the preview screen, set Format to Rekordbox, type the folder you'll extract the zip into, and click Download. You get one zip with a single music folder in it, holding subbox_rb_export.xml. Already have the tracks? Set Include to "XML only".`}
                                </Text>
                            </Stack>
                            <RekordboxImportSteps startAt={3} />
                        </Stack>
                    </Stack>
                </Modal>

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
                        detail: `${pl.songCount ?? 0} ${(pl.songCount ?? 0) === 1 ? 'track' : 'tracks'}`,
                        id: pl.id,
                        label: pl.name,
                        suffix: formatPlaylistPath(playlistPlaces?.get(pl.id)),
                    }))}
                    onSelectAll={handleSelectAll}
                    onSelectNone={handleSelectNone}
                    onToggle={handleTogglePlaylist}
                    scroll="area"
                    selected={selectedPlaylists}
                />

                {/* Optional, and per visit: compare with a USB or external drive too,
                    to see what it is missing (#314). Read only. Whatever is
                    missing from this computer is still what gets downloaded. */}
                {isElectron() && (
                    <DestinationPath
                        emptyLabel="No drive. Optional: choose your USB to see which of these tracks it's missing."
                        extra={
                            drivePath ? (
                                <Button
                                    onClick={() => setDrivePath(null)}
                                    size="xs"
                                    variant="subtle"
                                >
                                    Clear
                                </Button>
                            ) : undefined
                        }
                        label="Drive"
                        onChoose={handleSelectDrive}
                        path={drivePath}
                        tooltip="Pick the folder on your USB or external drive that your DJ software exports to. The preview then shows which of these tracks aren't on it yet. Nothing is written to the drive."
                    />
                )}

                <Button
                    disabled={selectedPlaylists.size === 0}
                    fullWidth
                    onClick={handleGetPlan}
                    size="md"
                    tooltip={{
                        label: isElectron()
                            ? 'Before anything is saved, see which tracks are missing locally, which you already have, and the total download size.'
                            : 'Before anything is saved, see every track that goes in the zip and the total download size.',
                        multiline: true,
                        openDelay: 300,
                        w: 300,
                    }}
                    variant="filled"
                >
                    Preview Download
                </Button>
            </Stack>
        );
    }

    // ── Planning (loading) ─────────────────────────────────────────────────
    if (view === 'planning') {
        return <SyncLoading label="Generating sync plan..." onCancel={handleBack} />;
    }

    // ── Downloading ────────────────────────────────────────────────────────
    if (view === 'downloading') {
        if (downloadRun?.progress) {
            const p = downloadRun.progress;
            const preparing = p.phase !== 'tracks';
            return (
                <SyncProgress
                    activeTracks={p.activeTracks}
                    detail={
                        <>
                            <Text size="sm">
                                {preparing
                                    ? preparingDetail(p)
                                    : `${p.nDone} / ${p.nTotal} tracks · ${formatBytes(p.bytesDone)} of ${formatBytes(p.bytesTotal)}` +
                                      (p.bytesTotal > 0
                                          ? ` (${Math.floor((100 * p.bytesDone) / p.bytesTotal)}%)`
                                          : '')}
                            </Text>
                            {!preparing && p.tracksSkipped > 0 && (
                                <Text c="dimmed" size="xs" ta="center">
                                    {p.tracksSkipped} already on this computer
                                </Text>
                            )}
                            {p.tracksFailed > 0 && (
                                <Text c="yellow" size="xs" ta="center">
                                    {p.tracksFailed} failed: press Download again afterwards to
                                    retry {p.tracksFailed === 1 ? 'it' : 'them'}
                                </Text>
                            )}
                            <Text c="dimmed" size="xs" ta="center">
                                Keep subbox open. If this stops, press Download again: tracks
                                already downloaded aren&apos;t downloaded twice.
                            </Text>
                            <Button onClick={handleCancelDownload} size="xs" variant="subtle">
                                Cancel
                            </Button>
                        </>
                    }
                    phaseLabel={DOWNLOAD_PHASE_LABELS[p.phase] ?? 'Downloading...'}
                />
            );
        }
        // The browser shows a download of its own only once it has the whole file.
        if (webReceived) {
            const { done, total } = webReceived;
            return (
                <SyncProgress
                    detail={
                        <>
                            <Text size="sm">
                                {total
                                    ? `${formatBytes(done)} of ${formatBytes(total)} (${Math.floor((100 * done) / total)}%)`
                                    : formatBytes(done)}
                            </Text>
                            <Text c="dimmed" size="xs" ta="center">
                                Keep this tab open. Your browser saves the file when it has all of
                                it.
                            </Text>
                        </>
                    }
                    phaseLabel="Downloading..."
                />
            );
        }
        return (
            <SyncLoading
                label={
                    !includeTracks
                        ? 'Preparing your Rekordbox XML...'
                        : isElectron()
                          ? 'Downloading and extracting tracks...'
                          : 'Preparing download...'
                }
                // Once the result is in, only Serato crates are left to write, and there is no
                // download to cancel.
                onCancel={downloadRun && !downloadRun.result ? handleCancelDownload : undefined}
            />
        );
    }

    const xmlHelpModal = (
        <Modal
            handlers={xmlHelpHandlers}
            opened={xmlHelpOpened}
            size="lg"
            title="Importing the XML into Rekordbox"
        >
            <Stack gap="lg">
                <Text size="sm">
                    After downloading, follow these steps to bring the exported playlists into your
                    Rekordbox collection.
                </Text>
                <Stack gap="md">
                    <RekordboxImportSteps />
                </Stack>
            </Stack>
        </Modal>
    );

    // ── Done ───────────────────────────────────────────────────────────────
    if (view === 'done') {
        // As the run was started, not as the format control says now.
        const doneTracks = downloadRun ? downloadRun.includeTracks : includeTracks;
        const doneXml = downloadRun ? downloadRun.includeRekordboxXml : includeRekordboxXml;
        const doneSerato = downloadRun?.seratoResult ?? seratoResult;
        const extractTo = !isElectron() && doneTracks && doneXml && webExtractPath.trim();
        // Usual for somebody getting their own library back: "0 tracks exported" read as a
        // download that had failed.
        const nothingNeeded =
            isElectron() && shownResult?.tracksExported === 0 && !shownResult.warnings;
        return (
            <SyncResult
                action={
                    <Button onClick={handleBack} size="md" variant="filled">
                        Start Over
                    </Button>
                }
                /* Nothing was fetched in the crates-only case, so don't call it a
                   download; the sentence underneath would contradict it. */
                title={!doneTracks && !doneXml ? 'Crates Written' : 'Download Complete'}
            >
                <Text c="dimmed" size="sm" ta="center">
                    {!doneTracks
                        ? doneXml
                            ? 'Rekordbox XML downloaded. No audio files, as requested.'
                            : 'Serato crates written from the tracks you already have. Nothing was downloaded.'
                        : nothingNeeded
                          ? `${doneXml ? 'Rekordbox XML saved. ' : ''}Your tracks were already on this computer, so none had to be downloaded.`
                          : shownResult
                            ? `${shownResult.tracksExported} track${shownResult.tracksExported === 1 ? '' : 's'} exported${
                                  doneXml
                                      ? isElectron()
                                          ? ', with a Rekordbox XML saved alongside them'
                                          : ", with subbox_rb_export.xml inside the zip's music folder"
                                      : ''
                              }.`
                            : 'Download finished.'}
                </Text>
                {extractTo && (
                    <Text size="sm">
                        Extract the zip into {extractTo}, so the tracks end up in{' '}
                        {musicRootFromExtractPath(webExtractPath)}.
                    </Text>
                )}
                {shownResult?.warnings && (
                    <Text c="yellow" size="sm">
                        {shownResult.warnings}
                    </Text>
                )}
                {xmlOnlyMissing > 0 && (
                    <Text c="yellow" data-testid="xml-only-missing-done" size="sm">
                        {xmlOnlyMissingSentence} Download again with tracks included to fetch{' '}
                        {xmlOnlyMissing === 1 ? 'it' : 'them'}.
                    </Text>
                )}
                {doneXml && (
                    <Button
                        data-testid="xml-import-steps"
                        leftSection={<Icon icon="info" />}
                        onClick={xmlHelpHandlers.open}
                        size="sm"
                        variant="default"
                    >
                        How to import it into Rekordbox
                    </Button>
                )}
                {xmlHelpModal}
                {isElectron() && (shownResult?.musicPath || shownResult?.xmlPath) && (
                    <Group gap="sm" justify="center" wrap="wrap">
                        {/* The user's own files, used in place, aren't in that folder. */}
                        {shownResult?.musicPath &&
                            !(nothingNeeded && shownResult.tracksInPlace) && (
                                <Button
                                    leftSection={<Icon icon="folder" />}
                                    onClick={handleOpenMusicFolder}
                                    size="sm"
                                    tooltip={{
                                        label: 'Open the folder your music was downloaded to',
                                    }}
                                    variant="default"
                                >
                                    Show Music
                                </Button>
                            )}
                        {shownResult?.xmlPath && (
                            <Button
                                leftSection={<Icon icon="folder" />}
                                onClick={handleRevealXml}
                                size="sm"
                                tooltip={{
                                    label: 'Reveal the downloaded Rekordbox XML in its folder',
                                }}
                                variant="default"
                            >
                                Show Rekordbox XML
                            </Button>
                        )}
                    </Group>
                )}
                {doneSerato && (
                    <SeratoWriteSummary
                        onShowFolder={() =>
                            ipc?.invoke('sync:open-folder', doneSerato.seratoFolder)
                        }
                        result={doneSerato}
                    />
                )}
            </SyncResult>
        );
    }

    // ── Preview plan ───────────────────────────────────────────────────────
    if (!plan) return null;

    const { metadata, summary, tracks } = plan;

    // Every track the drive is missing, in the drive plan's order, each marked by
    // whether this computer has it (#314).
    const driveOnComputer = new Set<MissingTrack>(driveCheck?.split.onComputer ?? []);
    const driveNotOnDrive: MissingTrack[] = driveCheck
        ? [...driveCheck.split.onComputer, ...driveCheck.split.toDownload]
        : [];

    // The web build can't read the user's disk, so it asks /sync/plan for a plan with
    // an empty localTracks list. pymix then has nothing to match server tracks
    // against, which fixes the whole classification: `existing` is always empty,
    // `tracksAlreadyPresent` is always 0, and `missing` is always every requested
    // track — so "N to download" only restates "N requested", and the Already Present
    // tab can only ever say "no existing tracks found locally".
    //
    // The plan is still worth fetching on web for its server-side file sizes (the
    // download-size badge is the one number a browser user actually needs before
    // pulling a zip), but it describes the zip's contents rather than a diff. So on
    // web this screen is a manifest: no tabs, no diff badges, just what's in the file.
    const isWeb = !isElectron();

    const writingSeratoCrates = includeSeratoCrates && Boolean(seratoFolder);

    // One button, one word, whatever the settings say. It used to rename itself
    // four ways -- "Download & Extract", "Write Serato Crates" -- which made the
    // button a second, worse copy of the controls above it: the same choice stated
    // twice, and the button moving under the cursor every time one of them changed.
    // What it does in detail is on its tooltip, and on the screen it lands on.
    const downloadButtonTooltip = !includeTracks
        ? includeRekordboxXml
            ? 'Download just the Rekordbox XML for these playlists, with no audio files.'
            : 'Write these playlists into your Serato library, pointing at tracks you already have.'
        : isElectron()
          ? includeRekordboxXml
              ? `Save the missing tracks into your local music folder, with a Rekordbox XML${writingSeratoCrates ? ' and Serato crates' : ''}.`
              : 'Save the missing tracks into your local music folder, then write these playlists into your Serato library as crates.'
          : 'Download the selected tracks as one zip, with the Rekordbox XML inside it.';

    // Where the tracks will end up (web only): the browser can't tell us this, so the
    // Rekordbox XML's track locations depend on the user telling us where the audio is
    // (or will be).
    const extractPathField = !isElectron() && includeRekordboxXml && (
        <Stack gap="xs">
            <TextInput
                description={
                    includeTracks
                        ? 'The zip holds a single music folder; extract it here so that folder sits directly inside.'
                        : 'Must match where the audio actually is, or Rekordbox won’t find it.'
                }
                label={
                    includeTracks
                        ? "Folder you'll extract music.zip into"
                        : 'Folder your tracks are in'
                }
                onChange={(e) => handleWebExtractPathChange(e.currentTarget.value)}
                placeholder={
                    includeTracks
                        ? 'e.g. /Users/you/Desktop or C:\\Users\\you\\Desktop'
                        : 'e.g. /Users/you/Music or C:\\Users\\you\\Music'
                }
                value={webExtractPath}
            />
            {/* The `music` segment is added for the user, so show the result:
                it's the only way to catch an unzipper that added a wrapper
                folder of its own (macOS Archive Utility does this for a
                multi-entry zip; Windows' Extract All always does) before the
                XML is built against a path that doesn't exist. */}
            {includeTracks && webExtractPath.trim().length > 0 && (
                <Text c="dimmed" size="xs">
                    Tracks must end up in{' '}
                    <Text component="span" size="xs" style={{ fontFamily: 'monospace' }}>
                        {musicRootFromExtractPath(webExtractPath)}
                    </Text>
                    . If your unzipper added an extra folder, move the music folder here.
                </Text>
            )}
        </Stack>
    );

    // The one thing the settings modal must not be allowed to hide: a setting that
    // isn't set yet, with the button dead because of it. Shown on the screen, next
    // to the control it sends you to.
    const blockedReason =
        !isElectron() && includeRekordboxXml && webExtractPath.trim().length === 0
            ? `Type the folder ${includeTracks ? "you'll extract into" : 'your tracks are in'} first. Rekordbox finds the tracks by it.`
            : isElectron() && includeSeratoCrates && !seratoFolder
              ? 'Choose your _Serato_ folder under the cog to write crates.'
              : null;

    // Pressing Download on this only finds out after minutes of work on the server (#332).
    const wontFit = includeTracks && freeSpace !== null && summary.downloadSizeBytes > freeSpace;

    const tabs = [
        { count: tracks.missing.length, key: 'missing' as const, label: 'Missing' },
        { count: tracks.existing.length, key: 'existing' as const, label: 'Already Present' },
        // The drive's own list: what to export to it, and where each track stands here.
        ...(driveCheck
            ? [{ count: driveNotOnDrive.length, key: 'drive' as const, label: 'Not on Drive' }]
            : []),
        { count: metadata.updates.length, key: 'metadata' as const, label: 'Metadata Updates' },
    ];

    // Shared by both layouts: the desktop plan's "Missing" tab and the web manifest
    // are the same list of tracks, described differently.
    const missingTrackList =
        tracks.missing.length === 0 ? (
            <Text c="dimmed" size="sm">
                {isWeb
                    ? 'These playlists have no tracks to download.'
                    : 'No missing tracks. Everything is already present locally.'}
            </Text>
        ) : (
            <TrackList
                row={(track) => ({
                    album: track.album,
                    artist: track.artist,
                    detail: (
                        <Group gap="xs">
                            {track.duration != null && (
                                <Text c="dimmed" size="xs">
                                    {formatDuration(track.duration)}
                                </Text>
                            )}
                            {track.fileSize != null && (
                                <Text c="dimmed" size="xs">
                                    {formatBytes(track.fileSize)}
                                </Text>
                            )}
                        </Group>
                    ),
                    title: track.title,
                })}
                tracks={tracks.missing}
            />
        );

    return (
        <SyncFlow
            error={error}
            footer={
                <Button
                    disabled={
                        // Both remaining clauses are now Serato-only: under Rekordbox
                        // there is always an XML to write, so there is always
                        // something to do. Serato with no folder chosen is the one
                        // way to reach this screen with nothing to produce.
                        (!includeTracks && !includeRekordboxXml && !writingSeratoCrates) ||
                        // Tracks asked for, but there are none to fetch and nothing else either.
                        (includeTracks &&
                            summary.tracksMissing === 0 &&
                            metadata.updates.length === 0 &&
                            !includeRekordboxXml &&
                            !writingSeratoCrates) ||
                        (!isElectron() &&
                            includeRekordboxXml &&
                            webExtractPath.trim().length === 0) ||
                        Boolean(rootUnavailable) ||
                        (wontFit && startAnyway !== plan)
                    }
                    fullWidth
                    onClick={handleDownload}
                    size="md"
                    tooltip={{
                        label:
                            blockedReason ??
                            (wontFit && startAnyway !== plan
                                ? 'There isn’t enough free space on this computer.'
                                : downloadButtonTooltip),
                        multiline: true,
                        openDelay: 300,
                        w: 300,
                    }}
                    variant="filled"
                >
                    Download
                </Button>
            }
            headerAction={
                <>
                    <ActionIcon
                        aria-label="Help"
                        icon="info"
                        iconProps={{ size: 'md' }}
                        onClick={xmlHelpHandlers.open}
                        size="sm"
                        tooltip={{ label: 'How to import the XML into Rekordbox' }}
                        variant="subtle"
                    />
                    <SyncSettingsButton onClick={settingsHandlers.open} />
                </>
            }
            onBack={handleBack}
            subtitle={
                driveCheck ? (
                    <Text c="dimmed" size="xs" style={{ wordBreak: 'break-all' }}>
                        Drive: {driveCheck.path}
                    </Text>
                ) : undefined
            }
            title="Download Preview"
        >
            {/* The only control left on the screen. Format is the one question a DJ
                answers with their own software's name, so it stays in the open;
                everything else -- what to include, where it lands -- is behind the
                cog, because it is either already right or set once and forgotten. */}
            <Group align="center" gap="sm" wrap="wrap">
                <FormatSelect
                    onChange={(next) => setLibraryFormat('download', next)}
                    value={format}
                />
                {/* Only when it isn't the default, so the screen stays quiet in the
                    case that needs no explaining. */}
                {!includeTracks && (
                    <Badge color="gray" size="sm" variant="light">
                        {includeRekordboxXml ? 'XML only' : 'Crates only'}
                    </Badge>
                )}
            </Group>

            {askExtractPath && extractPathField}

            {blockedReason && (
                <Text c="yellow" size="xs">
                    {blockedReason}
                </Text>
            )}

            {xmlOnlyMissing > 0 && !rootUnavailable && (
                <Stack data-testid="xml-only-missing" gap={6}>
                    <Text c="yellow" size="sm">
                        {xmlOnlyMissingSentence}
                    </Text>
                    <Group gap="xs">
                        <Button
                            onClick={() => setIncludeTracks(true)}
                            size="xs"
                            tooltip={{
                                label: "Include the tracks, so the ones that aren't here are downloaded into your music folder with the XML.",
                                multiline: true,
                                w: 260,
                            }}
                            variant="default"
                        >
                            Include tracks
                        </Button>
                        <Button onClick={() => setActiveTab('missing')} size="xs" variant="subtle">
                            Show which
                        </Button>
                    </Group>
                </Stack>
            )}

            {wontFit && (
                <Stack data-testid="download-wont-fit" gap={6}>
                    <Text c="yellow" size="sm">
                        This download is {formatBytes(summary.downloadSizeBytes)}, and this computer
                        has {formatBytes(freeSpace)} free. Free up some space, or choose fewer
                        playlists.
                    </Text>
                    {startAnyway !== plan && (
                        <Group gap="xs">
                            <Button
                                onClick={() => setSpaceChecks((n) => n + 1)}
                                size="xs"
                                variant="default"
                            >
                                Check again
                            </Button>
                            <Button
                                onClick={() => setStartAnyway(plan)}
                                size="xs"
                                tooltip={{
                                    label: 'Let Download start. It still stops before fetching anything if the tracks don’t fit.',
                                    multiline: true,
                                    w: 260,
                                }}
                                variant="subtle"
                            >
                                Download anyway
                            </Button>
                        </Group>
                    )}
                </Stack>
            )}

            {rootUnavailable && (
                <Stack data-testid="library-root-unavailable" gap={6}>
                    <Text c="yellow" size="sm">
                        Your library folder is unavailable: {rootUnavailable.reason}
                    </Text>
                    <Text c="dimmed" size="xs">
                        {rootUnavailable.root}
                    </Text>
                    <Group gap="xs">
                        <Button onClick={handleGetPlan} size="xs" variant="default">
                            Check again
                        </Button>
                        <Button onClick={settingsHandlers.open} size="xs" variant="subtle">
                            Change folder
                        </Button>
                        <Button
                            onClick={() => setIgnoreLibraryRoot(true)}
                            size="xs"
                            tooltip={{
                                label: 'Download the tracks your library folder would have covered, as subbox did before it had one.',
                                multiline: true,
                                w: 260,
                            }}
                            variant="subtle"
                        >
                            Download anyway
                        </Button>
                    </Group>
                </Stack>
            )}

            {/* Summary badges. The already-present / to-download / metadata-updates
                counts are a diff against the local library, which only exists on
                desktop — on web they are fixed at 0 / everything / a copy of the
                missing list, so they're left out rather than shown as noise. */}
            <SyncSummary
                items={[
                    {
                        color: 'blue',
                        label: `${summary.playlists} ${summary.playlists === 1 ? 'playlist' : 'playlists'}`,
                    },
                    {
                        color: 'blue',
                        label: isWeb
                            ? `${summary.tracksRequested} ${summary.tracksRequested === 1 ? 'track' : 'tracks'}`
                            : `${summary.tracksRequested} tracks requested`,
                    },
                    ...(isWeb
                        ? []
                        : [
                              {
                                  color: 'green',
                                  label: `${summary.tracksAlreadyPresent} already present`,
                              },
                              ...(plannedInPlace?.used &&
                              plannedInPlace.count - plannedInPlace.moved > 0
                                  ? [
                                        {
                                            color: 'teal',
                                            label: `${plannedInPlace.count - plannedInPlace.moved} found on this computer`,
                                        },
                                    ]
                                  : []),
                              // Moved inside the library folder since upload (#222).
                              ...(plannedInPlace?.used && plannedInPlace.moved > 0
                                  ? [
                                        {
                                            color: 'cyan',
                                            label: `${plannedInPlace.moved} found at a new location`,
                                        },
                                    ]
                                  : []),
                              // XML only downloads nothing, so these aren't "to
                              // download": they're the tracks it can't point at (#230).
                              {
                                  color: 'orange',
                                  label: includeTracks
                                      ? `${summary.tracksMissing} to download`
                                      : `${summary.tracksMissing} not on this computer`,
                              },
                              ...(summary.metadataUpdates > 0
                                  ? [
                                        {
                                            color: 'violet',
                                            label: `${summary.metadataUpdates} metadata updates`,
                                        },
                                    ]
                                  : []),
                          ]),
                    {
                        color: 'cyan',
                        label: `${formatBytes(summary.downloadSizeBytes)} download`,
                    },
                    ...(driveCheck
                        ? [
                              { color: 'grape', label: `${driveCheck.onDrive} on drive` },
                              {
                                  color: 'grape',
                                  label: `${driveNotOnDrive.length} not on drive`,
                              },
                          ]
                        : []),
                ]}
            />

            {/* Tab buttons (desktop only — on web there is only one non-empty list) */}
            {isWeb ? (
                <Text c="dimmed" size="sm">
                    {includeTracks
                        ? 'Tracks in this download'
                        : 'Tracks covered by the Rekordbox XML'}
                </Text>
            ) : (
                <Group gap="xs">
                    {tabs.map((tab) => (
                        <Button
                            key={tab.key}
                            onClick={() => setActiveTab(tab.key)}
                            size="xs"
                            variant={activeTab === tab.key ? 'filled' : 'subtle'}
                        >
                            {tab.label} ({tab.count})
                        </Button>
                    ))}
                </Group>
            )}

            {/* Tab content (web renders the one list on its own) */}
            <Stack gap="xs" key={activeTab} style={{ flex: 1, minHeight: 0 }}>
                {(isWeb || activeTab === 'missing') && missingTrackList}

                {!isWeb &&
                    activeTab === 'existing' &&
                    (tracks.existing.length === 0 ? (
                        <Text c="dimmed" size="sm">
                            No existing tracks found locally.
                        </Text>
                    ) : (
                        <TrackList
                            row={(track) => ({
                                album: track.album,
                                artist: track.artist,
                                detail: (
                                    <Badge color="green" size="sm" variant="light">
                                        {track.status}
                                    </Badge>
                                ),
                                title: track.title,
                            })}
                            tracks={tracks.existing}
                        />
                    ))}

                {!isWeb && activeTab === 'drive' && driveCheck && (
                    <Stack data-testid="drive-check" gap="xs" style={{ flex: 1, minHeight: 0 }}>
                        {driveNotOnDrive.length === 0 ? (
                            <Text c="dimmed" size="sm">
                                Every track in these playlists is already on the drive.
                            </Text>
                        ) : (
                            <>
                                <Text c="dimmed" size="xs">
                                    Export these to the drive from your DJ software.{' '}
                                    {driveCheck.split.toDownload.length > 0 &&
                                        (includeTracks
                                            ? 'The ones not on this computer are downloaded first.'
                                            : "The ones not on this computer aren't downloaded: XML only is set under the cog.")}
                                </Text>
                                <TrackList
                                    row={(track) => ({
                                        album: track.album,
                                        artist: track.artist,
                                        detail: driveOnComputer.has(track) ? (
                                            <Badge color="teal" size="sm" variant="light">
                                                on this computer
                                            </Badge>
                                        ) : (
                                            <Badge color="orange" size="sm" variant="light">
                                                {includeTracks
                                                    ? 'downloading'
                                                    : 'not on this computer'}
                                            </Badge>
                                        ),
                                        title: track.title,
                                    })}
                                    tracks={driveNotOnDrive}
                                />
                            </>
                        )}
                    </Stack>
                )}

                {!isWeb &&
                    activeTab === 'metadata' &&
                    (metadata.updates.length === 0 ? (
                        <Text c="dimmed" size="sm">
                            No metadata updates needed.
                        </Text>
                    ) : (
                        <TrackList
                            row={(update) => ({
                                artist: update.artist,
                                /* pymix doesn't populate `fields` today, so this
                                   renders nothing; it used to throw on
                                   undefined.map and take the whole preview screen
                                   down the moment this tab was opened. */
                                detail:
                                    update.fields && update.fields.length > 0 ? (
                                        <Group gap={4}>
                                            {update.fields.map((field) => (
                                                <Badge
                                                    color="violet"
                                                    key={field}
                                                    size="xs"
                                                    variant="light"
                                                >
                                                    {field}
                                                </Badge>
                                            ))}
                                        </Group>
                                    ) : undefined,
                                title: update.title,
                            })}
                            tracks={metadata.updates}
                        />
                    ))}
            </Stack>

            <SyncSettingsModal
                handlers={settingsHandlers}
                opened={settingsOpened}
                title="Download Settings"
            >
                {/* This device's own library folder (#219): tracks under it are found
                    in place on this computer even when uploaded from another. */}
                <LibraryRootSetting />

                {/* What comes out, rather than what format it is in. "I already have
                    these tracks, just give me the XML" is a real workflow, but it is
                    not the one anybody is in by default. */}
                <Stack gap="xs">
                    <Text fw={500} size="sm">
                        Include
                    </Text>
                    <SegmentedControl
                        data={[
                            {
                                label: format === 'rekordbox' ? 'Tracks + XML' : 'Tracks + crates',
                                value: 'tracks',
                            },
                            {
                                label: format === 'rekordbox' ? 'XML only' : 'Crates only',
                                value: 'file-only',
                            },
                        ]}
                        onChange={(next) => setIncludeTracks(next === 'tracks')}
                        value={includeTracks ? 'tracks' : 'file-only'}
                        w="fit-content"
                    />
                </Stack>

                {/* The one combination the format control can't express. Rekordbox-only:
                    under Serato the crates are already the output, so "also write
                    crates" would be asking for what is already happening. Desktop only
                    -- crates are written into the user's own _Serato_ folder against
                    the paths the download just landed on, which a browser can neither
                    know nor reach. */}
                {isElectron() && format === 'rekordbox' && (
                    <Stack gap="xs">
                        <Tooltip
                            label="Write these playlists into your Serato library as crates as well as the XML, pointing at the tracks downloaded here. Anything replaced is backed up first."
                            multiline
                            openDelay={300}
                            position="top-start"
                            w={300}
                        >
                            <span style={{ width: 'fit-content' }}>
                                <Checkbox
                                    checked={alsoWriteSeratoCrates}
                                    disabled={!seratoFolder}
                                    label="Also write Serato crates"
                                    onChange={(event) =>
                                        setAlsoWriteSeratoCrates(event.currentTarget.checked)
                                    }
                                    size="sm"
                                />
                            </span>
                        </Tooltip>
                        <DestinationPath
                            emptyLabel="No _Serato_ folder found. Choose one to enable this"
                            label="Serato Folder"
                            onChoose={handleSelectSeratoFolder}
                            path={seratoFolder}
                            tooltip="The _Serato_ folder your crates are written into. Normally inside your Music folder; on an external drive it is at the top level."
                        />
                    </Stack>
                )}

                {/* Where the crates go, when Serato is the format. Not optional here:
                    without a folder there is nothing to write, and the Download button
                    says so on the screen behind this. */}
                {isElectron() && format === 'serato' && (
                    <DestinationPath
                        emptyLabel="No _Serato_ folder found. Choose one to write crates"
                        label="Serato Folder"
                        onChoose={handleSelectSeratoFolder}
                        path={seratoFolder}
                        tooltip="The _Serato_ folder your crates are written into. Normally inside your Music folder; on an external drive it is at the top level."
                    />
                )}

                {/* Shown whenever this run will write crates, under either format:
                    the Rekordbox path writes them too when "Also write Serato crates"
                    is on, and it is the path a grid built in Rekordbox arrives by. */}
                {isElectron() && includeSeratoCrates && <SeratoOverwriteOptions />}

                {/* Where the Rekordbox XML is saved (desktop only) */}
                {isElectron() && includeRekordboxXml && (
                    <DestinationPath
                        emptyLabel="Default download folder"
                        extra={
                            xmlDir ? (
                                <Button
                                    onClick={handleResetXmlDirectory}
                                    size="xs"
                                    variant="subtle"
                                >
                                    Reset to default
                                </Button>
                            ) : undefined
                        }
                        label="XML Folder"
                        onChoose={handleSelectXmlDirectory}
                        path={xmlDir ?? defaultXmlDir}
                        tooltip="Where the Rekordbox XML is saved. By default it goes alongside your downloaded tracks."
                    />
                )}

                {extractPathField}
            </SyncSettingsModal>

            {xmlHelpModal}
        </SyncFlow>
    );
};
