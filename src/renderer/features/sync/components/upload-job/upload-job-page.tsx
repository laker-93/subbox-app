import { type ReactNode, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';

import { ContactLine } from '/@/renderer/features/help/components/contact';
import { MoreStorageButton } from '/@/renderer/features/signup/components/more-storage';
import {
    formatBytes,
    ImportStalled,
    JobOutcome,
    queuedImportText,
    SyncFlow,
    SyncLoading,
} from '/@/renderer/features/sync/components/shared';
import { UploadReportCard } from '/@/renderer/features/sync/components/upload-job/upload-report';
import { useDropRun } from '/@/renderer/features/sync/store/drop-upload-store';
import { useUploadJob } from '/@/renderer/features/sync/store/upload-jobs-store';
import {
    type RekordboxArtworkState,
    startRekordboxUpload,
    startSeratoUpload,
    type UploadRun,
    useUploadRunFor,
} from '/@/renderer/features/sync/store/upload-run-store';
import {
    gridsChecked,
    gridSummary,
    hasUploadProblems,
    nothingAdded,
} from '/@/renderer/features/sync/utils/upload-outcome';
import { invalidateTrackLists } from '/@/renderer/features/trash/api/track-trash';
import { queryClient } from '/@/renderer/lib/react-query';
import { AppRoute } from '/@/renderer/router/routes';
import { useCurrentServerWithCredential, useSetAppMode } from '/@/renderer/store';
import { type UploadJob } from '/@/shared/api/pymix/pymix-types';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { Paper } from '/@/shared/components/paper/paper';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';

// Subbox-only (subbox-workspace#119 UI items 2 + 4): one page per upload, whatever its source.
// A row per stage, each waiting / running / done / failed, with its own count and error. pymix
// counts every stage over the upload's own tracks (routers/uploads.py), so the page reads the
// same after leaving it or restarting the app. While this app is still sending the files, the
// transfer's counts come from the app itself, which has them first.

type StageState = 'done' | 'failed' | 'running' | 'skipped' | 'waiting';

export const SOURCE_LABELS: Record<UploadJob['source'], string> = {
    files: 'Files',
    rekordbox: 'Rekordbox',
    serato: 'Serato',
    watch: 'Watched folder',
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A thin progress bar. `under`, when given, is a lighter fill beneath `done` (beats found
 * beneath grids checked). */
export const Bar = ({ done, total, under }: { done: number; total: number; under?: number }) => {
    const pct = (n: number) => `${total ? Math.min(100, (n / total) * 100) : 0}%`;
    const fill = {
        background: 'var(--theme-colors-primary-filled)',
        height: '100%',
        left: 0,
        position: 'absolute',
        top: 0,
        transition: 'width 0.4s ease',
    } as const;
    return (
        <div
            aria-valuemax={total}
            aria-valuemin={0}
            aria-valuenow={done}
            role="progressbar"
            style={{
                background: 'var(--theme-colors-border)',
                borderRadius: 2,
                height: 4,
                overflow: 'hidden',
                position: 'relative',
                width: '100%',
            }}
        >
            {under !== undefined && (
                <div
                    data-testid="bar-under"
                    style={{ ...fill, opacity: 0.35, width: pct(Math.max(under, done)) }}
                />
            )}
            <div style={{ ...fill, width: pct(done) }} />
        </div>
    );
};

export const StageIcon = ({ state }: { state: StageState }) => {
    if (state === 'running') return <Spinner size={14} />;
    if (state === 'done') return <Icon color="success" icon="check" size="sm" />;
    if (state === 'failed') return <Icon color="error" icon="xCircle" size="sm" />;
    if (state === 'skipped') return <Icon color="muted" icon="minus" size="sm" />;
    return <Icon color="muted" icon="duration" size="sm" />;
};

const STATE_WORD: Record<StageState, string> = {
    done: 'Done',
    failed: 'Failed',
    running: '',
    skipped: 'Skipped',
    waiting: 'Waiting',
};

/** Covers read from Rekordbox's database after the import (#376); this run only. */
const ArtworkRow = ({ artwork }: { artwork: RekordboxArtworkState }) => {
    if (artwork.state === 'running') {
        return <StageRow name="Artwork" state="running" testId="artwork" />;
    }
    if (artwork.state === 'failed') {
        return <StageRow error={artwork.error} name="Artwork" state="failed" testId="artwork" />;
    }
    const added = artwork.embedded;
    const count = artwork.unavailable
        ? 'Skipped'
        : added > 0
          ? `${added} cover${added === 1 ? '' : 's'} added`
          : 'Nothing to add';
    const note = artwork.unavailable
        ? `Rekordbox artwork wasn't read: ${artwork.unavailable}.`
        : artwork.withArt === 0
          ? 'None of these tracks has artwork in Rekordbox.'
          : artwork.needed === 0
            ? 'Every track with artwork in Rekordbox already has a cover in your library.'
            : null;
    return (
        <StageRow
            count={count}
            error={
                artwork.failed.length
                    ? `${artwork.failed.length} cover${artwork.failed.length === 1 ? '' : 's'} could not be added`
                    : null
            }
            name="Artwork"
            state={artwork.unavailable ? 'skipped' : 'done'}
            testId="artwork"
        >
            {note && (
                <Text c="dimmed" size="xs">
                    {note}
                </Text>
            )}
        </StageRow>
    );
};

const StageRow = ({
    bar,
    children,
    count,
    error,
    name,
    state,
    testId,
}: {
    bar?: { done: number; total: number; under?: number };
    children?: ReactNode;
    count?: string;
    error?: null | string;
    name: string;
    state: StageState;
    testId: string;
}) => (
    <Stack data-state={state} data-testid={`upload-stage-${testId}`} gap={4} w="100%">
        <Group gap="xs" justify="space-between" wrap="nowrap">
            <Group gap="xs" wrap="nowrap">
                <StageIcon state={state} />
                <Text fw={600} size="sm">
                    {name}
                </Text>
            </Group>
            <Text c={state === 'failed' ? 'red' : 'dimmed'} size="sm" ta="right">
                {count ?? STATE_WORD[state]}
            </Text>
        </Group>
        {bar && state !== 'skipped' && <Bar done={bar.done} total={bar.total} under={bar.under} />}
        {error && (
            <Text c={state === 'failed' ? 'red' : 'yellow'} size="xs">
                {error}
            </Text>
        )}
        {children}
    </Stack>
);

const ofN = (done: number, total: number) => (total ? `${done} of ${total}` : undefined);

const TRANSFER_PHASE: Record<string, string> = {
    checking: 'Checking your library…',
    identifying: 'Reading your tracks…',
    mapping: 'Matching with your library…',
    'mapping-metadata': 'Tagging the uploaded files…',
    matching: 'Matching with your library…',
};

const COUNTED_PHASE: Record<string, string> = {
    identifying: 'Reading your tracks',
    'mapping-metadata': 'Tagging the uploaded files',
};

/** "storage limit exceeded" → "Storage limit exceeded." */
const sentence = (text: string) => {
    const t = text.trim();
    if (!t) return t;
    return `${t[0].toUpperCase()}${t.slice(1)}${/[.!?]$/.test(t) ? '' : '.'}`;
};

/** What a failed transfer means, in the words of the flow that hit it. */
const UploadError = ({ kind, text }: { kind?: null | string; text?: null | string }) => {
    if (kind === 'storage') {
        return (
            <Stack align="flex-start" gap="xs">
                <Text c="red" size="xs">
                    {sentence(text || 'Your library is full')}
                </Text>
                <MoreStorageButton size="xs" variant="outline" />
            </Stack>
        );
    }
    if (kind === 'forbidden') {
        return (
            <Text c="red" size="xs">
                This account can’t upload. Request an invite to upload your own music.
            </Text>
        );
    }
    if (kind === 'tagging') {
        return (
            <Text c="red" size="xs">
                Your tracks were uploaded, but the server couldn’t finish preparing them: {text}
            </Text>
        );
    }
    return text ? (
        <Text c="red" size="xs">
            {text}
        </Text>
    ) : null;
};

const SummaryLines = ({ job }: { job: UploadJob }) => {
    const s = (job.summary ?? {}) as Record<string, any>;
    const lines: Array<{ dim?: boolean; name?: boolean; text: string; warn?: boolean }> = [];
    const libraryDone = job.stages.library.done;
    if (typeof s.found === 'number') {
        lines.push({
            dim: true,
            text: `${plural(s.found, job.source === 'files' ? 'file' : 'track')} found`,
        });
    }
    if (typeof s.uploaded === 'number')
        lines.push({ text: `${plural(s.uploaded, 'track')} uploaded` });
    if (s.already > 0) lines.push({ dim: true, text: `${s.already} already in your library` });
    // The report says it once there is one.
    if (!job.report && !['skipped', 'waiting'].includes(job.stages.library.state)) {
        lines.push({ text: `${plural(libraryDone, 'track')} added to your library` });
    }
    const listed = (n: number, label: string, names?: string[]) => {
        if (!n) return;
        lines.push({ text: `${plural(n, 'track')} ${label}`, warn: true });
        for (const name of names ?? []) lines.push({ dim: true, name: true, text: name });
        if (names && n > names.length)
            lines.push({ dim: true, name: true, text: `…and ${n - names.length} more` });
    };
    listed(s.failed, 'couldn’t be uploaded', s.failed_names);
    listed(s.missing, 'not found on this computer', s.missing_names);
    listed(s.untagged, 'uploaded but not tagged, so not added', s.untagged_names);
    // Each name carries its own reason: no title, or (Serato) a file that's gone or unreadable.
    listed(s.dropped, 'left out', s.dropped_names);
    if (s.skipped > 0) {
        lines.push({ text: `${plural(s.skipped, 'file')} skipped`, warn: true });
        for (const name of s.skipped_names ?? []) lines.push({ dim: true, name: true, text: name });
    }
    if (s.unreadable?.length) {
        lines.push({ text: `${plural(s.unreadable.length, 'file')} couldn’t be read`, warn: true });
    }
    if (!lines.length) return null;
    return (
        <Stack data-testid="upload-summary" gap={2}>
            {lines.map((l, i) => (
                <Text
                    c={l.warn ? 'yellow' : l.dim ? 'dimmed' : undefined}
                    key={`${i}-${l.text}`}
                    size={l.name ? 'xs' : 'sm'}
                >
                    {l.text}
                </Text>
            ))}
        </Stack>
    );
};

/** A synthesized job for the moment between starting an upload and pymix's first answer. */
const pendingJob = (
    uploadId: string,
    run: null | UploadRun,
    source?: UploadJob['source'],
): UploadJob => ({
    created_at: Date.now() / 1000,
    label: null,
    source: run?.format ?? source ?? 'files',
    stages: {
        beats: { done: 0, state: 'waiting', total: 0 },
        grids: { done: 0, state: 'waiting', total: 0 },
        library: { done: 0, state: 'waiting', total: 0 },
        upload: { done: 0, state: 'running', total: 0 },
    },
    state: 'running',
    tracks: 0,
    updated_at: Date.now() / 1000,
    upload_id: uploadId,
});

export const UploadJobPage = ({ onBack, uploadId }: { onBack: () => void; uploadId: string }) => {
    const navigate = useNavigate();
    const setAppMode = useSetAppMode();
    const server = useCurrentServerWithCredential();
    const query = useUploadJob(uploadId);
    const run = useUploadRunFor(uploadId);
    const dropAny = useDropRun();
    const drop = dropAny?.uploadId === uploadId ? dropAny : null;

    // The library changed: the track lists show the new tracks.
    const libraryState = query.data?.stages.library.state;
    const lastLibraryState = useRef(libraryState);
    useEffect(() => {
        if (libraryState === 'done' && lastLibraryState.current !== 'done' && server?.id) {
            invalidateTrackLists(queryClient, server.id);
        }
        lastLibraryState.current = libraryState;
    }, [libraryState, server?.id]);

    if (query.data === null) {
        return (
            <SyncFlow onBack={onBack} title="Import">
                <Text c="dimmed" size="sm">
                    This import isn’t on the server any more.
                </Text>
            </SyncFlow>
        );
    }
    // Not answered yet: an upload this app is starting shows its first row at once; any other
    // waits for pymix rather than showing made-up stages.
    if (query.data === undefined && !run && !drop) {
        return <SyncLoading label="Loading the import…" />;
    }
    const pending = pendingJob(uploadId, run, drop ? 'files' : undefined);
    // pymix takes an upload it hasn't heard from for three minutes for one that stopped. After
    // the computer has slept, or a long time offline, this app is sending it all the same.
    const sending =
        run?.step === 'uploading' || drop?.phase === 'uploading' || drop?.phase === 'checking';
    const givenUp = sending && query.data?.stages.upload.error_kind === 'stopped';
    const job = givenUp
        ? { ...query.data!, stages: pending.stages, state: pending.state }
        : (query.data ?? pending);
    const { beats, grids, library, upload } = job.stages;

    // ── Upload row: the app's own counts while it is sending.
    let uploadState = upload.state as StageState;
    let uploadDone = upload.done;
    let uploadTotal = upload.total;
    let bytesDone = upload.bytes_done ?? 0;
    let bytesTotal = upload.bytes_total ?? 0;
    let transferNote: null | string = null;
    let active: string[] = [];
    const offline = !!(run?.step === 'uploading' ? run.progress?.offline : drop?.offline);
    if (run?.step === 'uploading') {
        uploadState = 'running';
        const p = run.progress;
        if (run.sent) {
            uploadDone = run.sent.done;
            uploadTotal = run.sent.total;
            bytesDone = run.sent.bytesSent ?? bytesDone;
            bytesTotal = run.sent.bytesTotal ?? bytesTotal;
        }
        if (p?.phase === 'uploading' && p.total > 0) {
            active = p.activeTracks ?? [];
        } else if (p) {
            // The two passes over every file are counted, so a long one is seen to move
            // (subbox-workspace#119 F3).
            const counted = COUNTED_PHASE[p.phase];
            transferNote =
                counted && p.total
                    ? `${counted}: ${Math.floor(p.uploaded)} of ${p.total}`
                    : (TRANSFER_PHASE[p.phase] ?? null);
        } else {
            transferNote = 'Getting ready…';
        }
    } else if (drop && (drop.phase === 'uploading' || drop.phase === 'checking')) {
        uploadState = 'running';
        uploadDone = drop.uploaded;
        uploadTotal = drop.total;
        bytesDone = drop.bytesUploaded;
        bytesTotal = drop.bytesTotal;
        active = drop.activeFiles;
        if (drop.phase === 'checking') transferNote = 'Getting ready…';
    }
    const sizeNote = bytesTotal ? ` (${formatBytes(bytesDone)} of ${formatBytes(bytesTotal)})` : '';
    const uploadCount =
        uploadState === 'skipped'
            ? 'Nothing to send'
            : uploadTotal
              ? `${uploadDone} of ${uploadTotal}${sizeNote}`
              : undefined;

    // ── Add to library: tracks counted in, or the import's own pass while it has no tracks.
    const libJob = library.job;
    const libCount =
        library.total > 0
            ? ofN(library.done, library.total)
            : libJob?.phase_n_total
              ? ofN(libJob.phase_n_processed ?? 0, libJob.phase_n_total)
              : undefined;
    const libPhase =
        library.state === 'running' && libJob?.phase
            ? {
                  applying_metadata: 'Applying cue points and metadata',
                  complete: 'Finishing up',
                  importing_audio: 'Importing into your library',
                  mapping_ids: 'Linking tracks to your library',
              }[libJob.phase]
            : library.state === 'waiting' &&
                (job.source === 'files' || job.source === 'watch') &&
                upload.state === 'done'
              ? 'Waiting for Sub-box to pick the files up (usually under a minute)'
              : null;
    // Behind another user's import (pymix imports.concurrency). An older pymix never says so.
    const libQueued = library.state === 'waiting' && (library.queued || libJob?.phase === 'queued');
    // Tracks are only counted in once the whole audio pass is over, so for a large library
    // the row read "0 of 9500" for minutes. The import's own count shows each pass moving.
    const prog = run?.step === 'importing' ? run.importProgress : null;
    const passCount =
        prog && prog.phase === libJob?.phase
            ? prog.phase === 'importing_audio'
                ? ofN(
                      Math.max(0, Math.min(prog.n_tracks_processed, prog.n_tracks_to_process)),
                      prog.n_tracks_to_process,
                  )
                : ofN(prog.phase_n_processed ?? 0, prog.phase_n_total ?? 0)
            : undefined;
    const libNote = libQueued
        ? queuedImportText(library.queue_position)
        : libPhase && passCount
          ? `${libPhase}: ${passCount}`
          : libPhase;

    // ── Beat grids: one row for finding beats and checking grids. The bar's lighter fill is
    // beats found, the solid fill grids checked. With no beats from this app (web player, an
    // older client, beats left to the server) the row is the grid checks alone.
    const notStarted = upload.state === 'failed' && library.state === 'skipped';
    const hasBeats = beats.state !== 'skipped';
    const checked = gridsChecked(grids);
    const gridTotal = grids.total || (hasBeats ? beats.total : 0);
    const gridRowState: StageState =
        beats.state === 'failed' || grids.state === 'failed'
            ? 'failed'
            : grids.state === 'skipped'
              ? beats.state === 'running'
                  ? 'running'
                  : 'skipped'
              : grids.state === 'done'
                ? // None could be checked: that is no tick, but the music is in all the same.
                  grids.failed && !checked
                    ? 'skipped'
                    : 'done'
                : grids.state === 'running' || beats.state === 'running'
                  ? 'running'
                  : 'waiting';
    const gridsCount =
        grids.state === 'skipped'
            ? notStarted
                ? 'Not started'
                : 'Not checked'
            : gridTotal
              ? `${checked} of ${gridTotal} checked`
              : undefined;
    const gridsPhase =
        beats.state === 'running'
            ? `Finding beats${beats.total ? ` · ${beats.done} of ${beats.total}` : ''}`
            : grids.state === 'running'
              ? 'Checking grids'
              : grids.state === 'done'
                ? gridSummary(grids)
                : null;
    // Once done, the summary line has the ones that couldn't be checked.
    const gridErrors = [
        beats.error,
        grids.state === 'done' && grids.failed ? null : grids.error,
    ].filter((e): e is string => !!e);

    const finished = job.state === 'done' && uploadState !== 'running';
    // Everything is in, and playable; only the grid checks are left. On a big library those
    // take hours, so the page must not still say "Importing…" over them.
    const onlyGridsLeft =
        !finished && library.state === 'done' && ['done', 'skipped'].includes(uploadState);
    const problems = hasUploadProblems(job);
    const onlyGridsFailed = finished && !problems && !!grids.failed;

    // ── What a failure offers, while this app still has the run that hit it.
    const tracksAreSafe =
        run?.step === 'done' &&
        !!run.error &&
        (run.importProgress?.phase === 'applying_metadata' ||
            run.importProgress?.phase === 'mapping_ids');
    const canFinish =
        run &&
        (run.step === 'tagging-failed' ||
            tracksAreSafe ||
            (run.step === 'done' && !!run.error && run.importProgress?.finishable));
    const canRetry =
        run &&
        (run.step === 'upload-failed' ||
            run.step === 'upload-error' ||
            (run.step === 'done' && !!run.error));
    const retry = (finish: boolean) => {
        if (!run || !server) return;
        if (run.format === 'rekordbox') {
            void startRekordboxUpload(
                finish ? { ...run.request, metadataOnly: true } : run.request,
                server,
            );
        } else {
            void startSeratoUpload(
                finish ? { ...run.request, cratesOnly: true } : run.request,
                server,
            );
        }
    };
    const stoppedNote = upload.error_kind === 'stopped' && upload.state === 'failed';

    const when = new Date(job.created_at * 1000).toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
    });

    return (
        <SyncFlow
            onBack={onBack}
            overflow="auto"
            subtitle={
                <Text c="dimmed" data-testid="upload-job-subtitle" size="sm">
                    {[SOURCE_LABELS[job.source], job.label, when].filter(Boolean).join(' · ')}
                </Text>
            }
            title={
                finished
                    ? problems
                        ? nothingAdded(job)
                            ? 'Nothing was added'
                            : 'Done, with problems'
                        : onlyGridsFailed
                          ? 'Added to your library'
                          : 'Done'
                    : onlyGridsLeft
                      ? 'Added to your library'
                      : 'Importing…'
            }
        >
            {onlyGridsLeft && (
                <Text data-testid="upload-only-grids-left" size="sm">
                    Your tracks are ready to play. Sub-box is still checking their beat grids.
                </Text>
            )}
            {onlyGridsFailed && (
                <Text data-testid="upload-only-grids-failed" size="sm">
                    Your tracks are ready to play. Sub-box couldn’t check{' '}
                    {checked ? 'some of their beat grids' : 'their beat grids'}.
                </Text>
            )}
            <Paper data-testid="upload-job" p="md" withBorder>
                <Stack gap="md">
                    <StageRow
                        bar={uploadTotal ? { done: uploadDone, total: uploadTotal } : undefined}
                        count={uploadCount}
                        name="Upload"
                        // No tick for sending none of them: they were all left out.
                        state={
                            uploadState === 'done' && uploadTotal > 0 && !uploadDone
                                ? 'skipped'
                                : uploadState
                        }
                        testId="upload"
                    >
                        {offline && (
                            <Text c="yellow" data-testid="upload-offline" size="xs">
                                Can’t reach Sub-box. Check your internet connection. The upload
                                carries on by itself when it’s back.
                            </Text>
                        )}
                        {transferNote && (
                            <Text c="dimmed" size="xs">
                                {transferNote}
                            </Text>
                        )}
                        {/* By place: two tracks being sent can have one name (#297). */}
                        {active.slice(0, 3).map((name, i) => (
                            <Text c="dimmed" key={i} size="xs" truncate>
                                {name}
                            </Text>
                        ))}
                        {uploadState === 'failed' && (
                            <UploadError kind={upload.error_kind} text={upload.error} />
                        )}
                        {uploadState !== 'failed' && upload.error && (
                            <Text c="yellow" size="xs">
                                {upload.error}
                            </Text>
                        )}
                    </StageRow>
                    <StageRow
                        bar={
                            library.total ? { done: library.done, total: library.total } : undefined
                        }
                        count={library.state === 'skipped' ? 'Not started' : libCount}
                        error={library.error && sentence(library.error)}
                        name="Add to library"
                        state={library.state}
                        testId="library"
                    >
                        {libNote && (
                            <Text c="dimmed" size="xs">
                                {libNote}
                            </Text>
                        )}
                        {run?.step === 'importing' && !libQueued && (
                            <ImportStalled movedAt={run.importMovedAt} />
                        )}
                    </StageRow>
                    {run?.format === 'rekordbox' && run.artwork && (
                        <ArtworkRow artwork={run.artwork} />
                    )}
                    <StageRow
                        bar={
                            gridTotal
                                ? {
                                      done: checked,
                                      total: gridTotal,
                                      under: hasBeats ? beats.done : undefined,
                                  }
                                : undefined
                        }
                        count={gridsCount}
                        name="Beat grids"
                        state={gridRowState}
                        testId="grids"
                    >
                        {gridsPhase && (
                            <Text c="dimmed" data-testid="upload-grids-phase" size="xs">
                                {gridsPhase}
                            </Text>
                        )}
                        {gridErrors.map((e) => (
                            <Text
                                c={gridRowState === 'failed' ? 'red' : 'yellow'}
                                key={e}
                                size="xs"
                            >
                                {e}
                            </Text>
                        ))}
                        {(checked > 0 || (grids.state === 'done' && !grids.failed)) &&
                            grids.state !== 'skipped' && (
                                <Group>
                                    <Button
                                        data-testid="upload-open-grid-fixes"
                                        onClick={() => {
                                            setAppMode('library');
                                            navigate(AppRoute.DJ_GRID_FIXES);
                                        }}
                                        size="xs"
                                        variant="outline"
                                    >
                                        Open grid fixes
                                    </Button>
                                </Group>
                            )}
                    </StageRow>
                </Stack>
            </Paper>

            {stoppedNote && (
                <Text c="dimmed" size="sm">
                    The app closed or lost its connection while sending. Start the upload again:
                    files already sent are skipped.
                </Text>
            )}

            {job.report && <UploadReportCard gridsState={grids.state} report={job.report} />}
            <SummaryLines job={job} />
            {finished && problems && <ContactLine about={`Upload ${uploadId}`} />}
            {libJob && !libJob.in_progress && (
                <JobOutcome
                    align="start"
                    progress={{
                        in_progress: false,
                        n_tracks_processed: library.done,
                        n_tracks_to_process: library.total,
                        percentage_complete: 100,
                        phase: (libJob.phase ?? null) as never,
                        phases: libJob.phases,
                        reason: libJob.reason ?? '',
                        result: !!libJob.result,
                        trash_batch_id: libJob.trash_batch_id,
                        warnings: libJob.warnings,
                    }}
                    source={
                        job.source === 'rekordbox'
                            ? 'Rekordbox'
                            : job.source === 'serato'
                              ? 'Serato'
                              : undefined
                    }
                />
            )}

            {(canFinish || canRetry) && (
                <Group>
                    {canFinish && (
                        <Button onClick={() => retry(true)} size="sm" variant="filled">
                            Finish Import
                        </Button>
                    )}
                    {canRetry && (
                        <Button
                            onClick={() => retry(false)}
                            size="sm"
                            variant={canFinish ? 'default' : 'filled'}
                        >
                            {canFinish ? 'Upload again' : 'Retry'}
                        </Button>
                    )}
                </Group>
            )}
        </SyncFlow>
    );
};
