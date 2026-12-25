// Sending one dropped file through a bad connection.
//
// A dropped file used to get three attempts over eight seconds, so a phone or laptop that lost
// its wifi for half a minute lost every file in the drop. The Rekordbox and Serato uploads wait
// an outage out (main process, network-retry.ts); this is the same for Files, in the browser.

/** How long an upload waits for the connection before giving up. As network-retry.ts. */
export const CONNECTION_WAIT_MS = 30 * 60 * 1000;
const PROBE_EVERY_MS = 3_000;
/** A failure that isn't an outage: the server refused, or keeps dropping this one file. */
const RETRY_DELAYS_MS = [2_000, 6_000];
/** After a cut the server can hold the half-sent file for a minute before it lets go of it. */
const HELD_RETRIES = 12;
const HELD_RETRY_MS = 10_000;

const statusOf = (err: unknown) =>
    (err as { response?: { status?: number } })?.response?.status ?? null;

/**
 * Whether anything answers at `url`, whatever it says. `no-cors` because the answer isn't
 * read, so a proxy's error page without CORS headers still counts.
 */
export const serverAnswers = async (url: string): Promise<boolean> => {
    try {
        await fetch(url, {
            cache: 'no-store',
            mode: 'no-cors',
            signal: AbortSignal.timeout(10_000),
        });
        return true;
    } catch {
        return false;
    }
};

/** `up`: the server answers now. `back`: it was away and has returned. `gone`: gave up. */
type Connection = 'back' | 'gone' | 'up';

/**
 * One wait shared by every file being sent. Answers at once while the server does; otherwise
 * says it's offline and polls until the server is back, CONNECTION_WAIT_MS is up or the
 * upload is stopped.
 */
export const connectionWait = (args: {
    onOffline: (offline: boolean) => void;
    probe: () => Promise<boolean>;
    signal?: AbortSignal;
    sleep: (ms: number) => Promise<void>;
}) => {
    const { onOffline, probe, signal, sleep } = args;
    let waiting: null | Promise<Connection> = null;
    const wait = async (): Promise<Connection> => {
        if (await probe()) return 'up';
        onOffline(true);
        try {
            for (let waited = 0; waited < CONNECTION_WAIT_MS; waited += PROBE_EVERY_MS) {
                await sleep(PROBE_EVERY_MS);
                if (signal?.aborted) return 'gone';
                if (await probe()) return 'back';
            }
            return 'gone';
        } finally {
            onOffline(false);
        }
    };
    return () => {
        waiting ??= wait().finally(() => {
            waiting = null;
        });
        return waiting;
    };
};

/** Send one file, waiting out an outage. Rejects with the last error if it can't be sent. */
export const sendRidingOut = async (args: {
    connection: () => Promise<Connection>;
    /** Is the whole file on the server already? What a cut lost may have been the answer. */
    isSent: () => Promise<boolean>;
    send: () => Promise<void>;
    signal: AbortSignal;
    sleep: (ms: number) => Promise<void>;
}): Promise<void> => {
    const { connection, isSent, send, signal, sleep } = args;
    let wasCut = false;
    let failures = 0;
    let held = 0;
    for (;;) {
        try {
            await send();
            return;
        } catch (err) {
            if (signal.aborted) throw err;
            const status = statusOf(err);
            if (status === 409 && wasCut) {
                if (await isSent().catch(() => false)) return;
                if (held++ >= HELD_RETRIES) throw err;
                await sleep(HELD_RETRY_MS);
            } else {
                // No status: nothing came back. An outage is waited out and costs no attempt.
                const link = status === null ? await connection() : 'up';
                if (status === null) wasCut = true;
                if (link === 'gone') throw err;
                if (link === 'up') {
                    const retryable =
                        status === null || status >= 500 || status === 408 || status === 429;
                    if (!retryable || failures >= RETRY_DELAYS_MS.length) throw err;
                    await sleep(RETRY_DELAYS_MS[failures++]);
                }
            }
            if (signal.aborted) throw err;
        }
    }
};
