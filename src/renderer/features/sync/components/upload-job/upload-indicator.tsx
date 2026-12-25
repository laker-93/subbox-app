import { describeRunning } from '/@/renderer/features/sync/components/upload-job/uploads-list';
import {
    openUploadJob,
    useRunningUploadJobs,
} from '/@/renderer/features/sync/store/upload-jobs-store';
import { Button } from '/@/shared/components/button/button';
import { Spinner } from '/@/shared/components/spinner/spinner';

// Subbox-only (subbox-workspace#119 UI item 4): a running upload, from anywhere in the app.
// One click opens its page. With more than one running, the newest; the Uploads list has all.

export const UploadIndicator = () => {
    const running = useRunningUploadJobs();
    const job = running[0];
    if (!job) return null;
    return (
        <Button
            data-testid="upload-indicator"
            // The page headers make room for it by this (main-content.module.css).
            data-upload-indicator
            leftSection={<Spinner size={10} />}
            onClick={() => openUploadJob(job.upload_id)}
            size="xs"
            tooltip={{ label: `${describeRunning(job)}. Open this import.`, openDelay: 300 }}
            variant="subtle"
        >
            {job.stages.library.state === 'done' ? 'Checking grids…' : 'Importing…'}
            {running.length > 1 ? ` (${running.length})` : ''}
        </Button>
    );
};
