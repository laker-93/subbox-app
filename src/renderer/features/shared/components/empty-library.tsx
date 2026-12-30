import { useQuery, useQueryClient } from '@tanstack/react-query';
import isElectron from 'is-electron';
import { type ReactNode, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { useListContext } from '/@/renderer/context/list-context';
import { GUIDE_URLS } from '/@/renderer/features/home/components/landing-content';
import { EmptyListNote } from '/@/renderer/features/shared/components/empty-list-note';
import {
    GetDesktopApp,
    SendToComputer,
} from '/@/renderer/features/signup/components/get-desktop-app';
import { songsQueries } from '/@/renderer/features/songs/api/songs-api';
import {
    setSyncTab,
    useRunningUploadJobs,
} from '/@/renderer/features/sync/store/upload-jobs-store';
import { useIsMobile } from '/@/renderer/hooks/use-is-mobile';
import { useAppStoreActions, useCurrentServerId } from '/@/renderer/store';
import { Button } from '/@/shared/components/button/button';
import { Center } from '/@/shared/components/center/center';
import { Icon } from '/@/shared/components/icon/icon';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import { SongListSort, SortOrder } from '/@/shared/types/domain-types';

/**
 * Stands in for a library page while the library has no tracks at all. A new account used
 * to get blank pages, with nothing to say that music is added under Sync. A page that is
 * empty only because of a filter still shows its own list.
 */
export const EmptyLibraryGate = ({
    children,
    wait,
}: {
    children: ReactNode;
    /** Hold the page back until the count is known, for one that fails on an empty library. */
    wait?: boolean;
}) => {
    const queryClient = useQueryClient();
    const serverId = useCurrentServerId();
    const { data: trackCount, isLoading } = useQuery({
        ...songsQueries.listCount({
            query: { sortBy: SongListSort.NAME, sortOrder: SortOrder.ASC },
            serverId,
        }),
        // So the page fills in by itself when the first upload lands.
        refetchInterval: (query) => (query.state.data === 0 ? 10_000 : false),
        refetchOnMount: (query) => (query.state.data === 0 ? 'always' : true),
    });
    const isEmpty = trackCount === 0;

    // The pages behind this one may have cached their own zeros.
    const wasEmpty = useRef(false);
    useEffect(() => {
        if (wasEmpty.current && !isEmpty) {
            void queryClient.invalidateQueries({
                predicate: ({ queryKey }) => queryKey[0] === serverId,
            });
        }
        wasEmpty.current = isEmpty;
    }, [isEmpty, queryClient, serverId]);

    if (isEmpty) return <EmptyLibrary />;
    if (wait && isLoading) return <Spinner container />;

    return (
        <>
            {children}
            <EmptyListNote />
        </>
    );
};

const EmptyLibrary = () => {
    const { t } = useTranslation();
    const isMobile = useIsMobile();
    const electron = isElectron();
    const uploading = useRunningUploadJobs().length > 0;
    const { setAppMode } = useAppStoreActions();

    // The list that would have counted itself isn't there to fill in the header's count.
    const { setItemCount } = useListContext();
    useEffect(() => setItemCount?.(0), [setItemCount]);

    const offerApp = !electron && !isMobile && !uploading;

    const openUpload = () => {
        setSyncTab('upload');
        setAppMode('sync');
    };

    const description = uploading
        ? t('page.emptyLibrary.uploading', {
              defaultValue: 'Your upload is being added. Your music appears here when it is done.',
          })
        : isMobile
          ? t('page.emptyLibrary.mobile', {
                defaultValue:
                    'Open Sub-box on a computer to add your music. To listen on your phone, use a music app.',
            })
          : electron
            ? t('page.emptyLibrary.description', {
                  defaultValue: 'Add music from Rekordbox, Serato or a folder of audio files.',
              })
            : t('page.emptyLibrary.web', {
                  defaultValue:
                      'Get the desktop app to bring in your Rekordbox or Serato playlists, with their cue points and beat grids.',
              });

    return (
        <Center style={{ height: '100%', minHeight: '50vh', padding: 'var(--theme-spacing-lg)' }}>
            <Stack align="center" gap="sm" maw={360}>
                <Icon icon="upload" size="xl" />
                <Text fw={600} ta="center">
                    {uploading
                        ? t('page.emptyLibrary.uploadingTitle', {
                              defaultValue: 'Your music is on its way',
                          })
                        : t('page.emptyLibrary.title', { defaultValue: 'Your library is empty' })}
                </Text>
                <Text c="dimmed" size="sm" ta="center">
                    {description}
                </Text>
                {isMobile && !uploading && !electron && (
                    <>
                        <SendToComputer />
                        <Button component="a" href={GUIDE_URLS.phone} size="sm" variant="subtle">
                            {t('page.emptyLibrary.setUpPhone', {
                                defaultValue: 'Set up your phone',
                            })}
                        </Button>
                    </>
                )}
                {offerApp && <GetDesktopApp align="center" />}
                {!isMobile && (
                    <Button onClick={openUpload} size="sm" variant={offerApp ? 'subtle' : 'filled'}>
                        {uploading
                            ? t('page.emptyLibrary.seeUpload', { defaultValue: 'See the upload' })
                            : offerApp
                              ? t('page.emptyLibrary.addFiles', {
                                    defaultValue: 'Add music files in the browser',
                                })
                              : t('page.emptyLibrary.addMusic', { defaultValue: 'Add music' })}
                    </Button>
                )}
            </Stack>
        </Center>
    );
};
