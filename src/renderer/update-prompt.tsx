import { useQuery } from '@tanstack/react-query';
import isElectron from 'is-electron';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import semver from 'semver';

import packageJson from '../../package.json';

import { PymixController } from '/@/renderer/api/pymix/pymix-controller';
import { queryKeys } from '/@/renderer/api/query-keys';
import { urlConfig } from '/@/renderer/config/url-config';
import { Button } from '/@/shared/components/button/button';
import { Dialog } from '/@/shared/components/dialog/dialog';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { Modal } from '/@/shared/components/modal/modal';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import { UpdateStatus } from '/@/shared/types/update-status';

const POLICY_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const RELEASES_URL = 'https://github.com/laker-93/subbox-app/releases/latest';

const utils = isElectron() ? window.api?.utils : null;

const noop = () => {};

/** The main process's update status: asked for on mount, then kept current by pushes. */
const useUpdateStatus = (): null | UpdateStatus => {
    const [status, setStatus] = useState<null | UpdateStatus>(null);

    useEffect(() => {
        if (!utils?.getUpdateStatus) return undefined;
        let live = true;
        const unsubscribe = utils.onUpdateStatus((next) => setStatus(next));
        utils
            .getUpdateStatus()
            .then((initial) => {
                // A push that landed while the request was in flight is newer; keep it.
                if (live) setStatus((current) => current ?? initial);
            })
            .catch(noop);
        return () => {
            live = false;
            unsubscribe();
        };
    }, []);

    return status;
};

/**
 * The oldest client pymix still supports (GET /client/policy), or null. Unauthenticated,
 * so it works before login and when login is what an old client has broken. Desktop only:
 * the web player is served by the same deploy as pymix, so it is never behind.
 */
const useMinimumVersion = (): null | string => {
    const { data } = useQuery({
        enabled: isElectron() && Boolean(urlConfig.pymix),
        queryFn: ({ signal }) =>
            PymixController.getClientPolicy({ baseUrl: urlConfig.pymix, signal }),
        queryKey: queryKeys.clientPolicy.root(),
        refetchInterval: POLICY_CHECK_INTERVAL_MS,
        refetchIntervalInBackground: true,
        retry: 2,
        staleTime: POLICY_CHECK_INTERVAL_MS,
    });

    const minVersion = data?.min_version ?? null;
    return minVersion && semver.valid(minVersion) ? minVersion : null;
};

/**
 * Tells a desktop user their Subbox is out of date.
 *
 * - Below pymix's minimum version: a modal that can't be dismissed, because that client
 *   is known to misbehave against the server.
 * - Otherwise, once a newer release exists: a corner dialog, dismissible for the session. On Windows/Linux
 *   electron-updater has already downloaded it, so it offers a restart; on macOS (not
 *   notarized, so no self-install) and wherever the download failed, it links straight
 *   to this platform's installer.
 */
export const UpdatePrompt = () => {
    const { t } = useTranslation();
    const status = useUpdateStatus();
    const minVersion = useMinimumVersion();
    // "Later" hides the prompt until the app is next opened, or a newer release turns up.
    const [dismissedVersion, setDismissedVersion] = useState<null | string>(null);

    if (!isElectron()) return null;

    const currentVersion = packageJson.version;
    const latestVersion = status?.latestVersion ?? null;
    const downloaded = status?.state === 'downloaded';
    const downloadUrl = status?.downloadUrl ?? RELEASES_URL;

    const action = downloaded ? (
        <Button onClick={() => utils?.installUpdate()} size="sm" variant="filled">
            {t('common.restartToUpdate', { defaultValue: 'Restart to update' })}
        </Button>
    ) : (
        <Button
            component="a"
            href={downloadUrl}
            rightSection={<Icon icon="externalLink" size="sm" />}
            size="sm"
            target="_blank"
            variant="filled"
        >
            {t('common.downloadUpdate', { defaultValue: 'Download' })}
        </Button>
    );

    const required = minVersion !== null && semver.lt(currentVersion, minVersion);
    if (required) {
        return (
            <Modal
                closeOnClickOutside={false}
                closeOnEscape={false}
                handlers={{ close: noop, open: noop, toggle: noop }}
                opened
                size="md"
                title={t('common.updateRequired', { defaultValue: 'Update required' })}
                withCloseButton={false}
                zIndex={60000}
            >
                <Stack gap="md">
                    <Text>
                        {t('common.updateRequiredBody', {
                            current: currentVersion,
                            defaultValue:
                                'This version of Subbox ({{current}}) no longer works with the server. Install {{minimum}} or later to keep using it.',
                            minimum: minVersion,
                        })}
                    </Text>
                    {status?.state === 'downloading' && (
                        <Text isMuted size="sm">
                            {t('common.updateDownloading', {
                                defaultValue:
                                    'The update is downloading in the background; you can restart into it when it is ready.',
                            })}
                        </Text>
                    )}
                    <Group justify="flex-end">{action}</Group>
                </Stack>
            </Modal>
        );
    }

    const offered = latestVersion !== null && (downloaded || status?.state === 'available');
    if (!offered || dismissedVersion === latestVersion) return null;

    const handleLater = () => setDismissedVersion(latestVersion);

    return (
        <Dialog
            onClose={handleLater}
            opened
            position={{ bottom: 100, right: 12 }}
            radius="md"
            size="lg"
            withCloseButton
        >
            <Stack gap="md">
                <Text fw={700} size="md">
                    {downloaded
                        ? t('common.updateReady', {
                              defaultValue: 'Subbox {{latest}} is ready to install',
                              latest: latestVersion,
                          })
                        : t('common.updateAvailable', {
                              defaultValue: 'Subbox {{latest}} is available',
                              latest: latestVersion,
                          })}
                </Text>
                <Text isMuted size="sm">
                    {t('common.updateCurrentVersion', {
                        current: currentVersion,
                        defaultValue: "You're on {{current}}.",
                    })}
                </Text>
                <Group justify="flex-end">
                    <Button onClick={handleLater} size="sm" variant="default">
                        {t('common.later', { defaultValue: 'Later' })}
                    </Button>
                    {action}
                </Group>
            </Stack>
        </Dialog>
    );
};
