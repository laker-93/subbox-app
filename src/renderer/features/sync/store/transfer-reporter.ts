import type { UploadJobTransfer } from '/@/shared/api/pymix/pymix-types';

/** How often a running transfer is reported: pymix reads one silent for 3 minutes as stopped. */
const REPORT_EVERY_MS = 3_000;
const HEARTBEAT_MS = 30_000;
/** How long the last report waits for one still on its way, which may never be answered. */
const SETTLE_MS = 10_000;

type Send = (
    body: { summary?: Record<string, unknown>; transfer: UploadJobTransfer },
    options?: { mustArrive?: boolean },
) => Promise<void>;

/** Only the fields given: an undefined one must not wipe the last count sent. */
const defined = (t: UploadJobTransfer): UploadJobTransfer =>
    Object.fromEntries(Object.entries(t).filter(([, v]) => v !== undefined));

/**
 * Reports a running transfer: the latest counts at most every few seconds, and a heartbeat
 * while nothing moves (matching, tagging), so pymix can tell a transfer that is slow from one
 * whose app has gone. `stop()` sends the last state, after any report still on its way: two
 * requests can arrive in either order, and a count landing last left a finished upload
 * "sending" for good.
 */
export const createTransferReporter = (sendReport: null | Send) => {
    let latest: UploadJobTransfer = {};
    let sentAt = 0;
    let timer: null | ReturnType<typeof setTimeout> = null;
    let onItsWay: Promise<unknown> = Promise.resolve();
    const send = () => {
        timer = null;
        sentAt = Date.now();
        if (sendReport) onItsWay = Promise.allSettled([onItsWay, sendReport({ transfer: latest })]);
    };
    const heartbeat = sendReport ? setInterval(send, HEARTBEAT_MS) : null;
    return {
        stop: async (last: UploadJobTransfer, summary?: Record<string, unknown>) => {
            if (heartbeat) clearInterval(heartbeat);
            if (timer) clearTimeout(timer);
            latest = { ...latest, ...defined(last) };
            if (!sendReport) return;
            let giveUp: ReturnType<typeof setTimeout> | undefined;
            await Promise.race([
                onItsWay,
                new Promise((resolve) => (giveUp = setTimeout(resolve, SETTLE_MS))),
            ]);
            clearTimeout(giveUp);
            await sendReport({ summary, transfer: latest }, { mustArrive: true });
        },
        update: (transfer: UploadJobTransfer) => {
            latest = { ...latest, ...defined(transfer) };
            if (!sendReport || timer) return;
            const wait = Math.max(0, REPORT_EVERY_MS - (Date.now() - sentAt));
            timer = setTimeout(send, wait);
        },
    };
};
