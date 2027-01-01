import { useTranslation } from 'react-i18next';

import styles from './mode-toggle.module.css';

import { StorageIndicator } from '/@/renderer/features/billing/components/storage-indicator';
import { openHelp } from '/@/renderer/features/help/utils/open-help';
import { UploadIndicator } from '/@/renderer/features/sync/components/upload-job/upload-indicator';
import { useDownloadRunActive } from '/@/renderer/features/sync/store/download-run-store';
import { useDownloadStep } from '/@/renderer/features/sync/store/kept-state';
import { useUploadRunActive } from '/@/renderer/features/sync/store/upload-run-store';
import { AppMenu } from '/@/renderer/features/titlebar/components/app-menu';
import { useAppMode, useAppStoreActions } from '/@/renderer/store';
import { AppMode } from '/@/renderer/store/app.store';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Button } from '/@/shared/components/button/button';
import { DropdownMenu } from '/@/shared/components/dropdown-menu/dropdown-menu';
import { Icon } from '/@/shared/components/icon/icon';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Tooltip } from '/@/shared/components/tooltip/tooltip';

interface ModeToggleProps {
    withAppMenu?: boolean;
}

export const ModeToggle = ({ withAppMenu = true }: ModeToggleProps) => {
    const { t } = useTranslation();
    const appMode = useAppMode();
    const { setAppMode } = useAppStoreActions();
    // An upload keeps going while the user is in the library; this is how they can
    // tell without opening Sync.
    const uploadRunning = useUploadRunActive();
    const [downloadStep] = useDownloadStep();
    const planning = downloadStep === 'planning';
    // The web player's download is one browser file, with no run of its own.
    const downloadRunning = useDownloadRunActive() || downloadStep === 'downloading';

    return (
        <div className={styles.modeToggleBar}>
            {withAppMenu && appMode === 'sync' && (
                <DropdownMenu position="bottom-start">
                    <DropdownMenu.Target>
                        <Button p="0">
                            <Icon icon="menu" size="lg" />
                        </Button>
                    </DropdownMenu.Target>
                    <DropdownMenu.Dropdown>
                        <AppMenu />
                    </DropdownMenu.Dropdown>
                </DropdownMenu>
            )}
            <div style={{ alignItems: 'center', display: 'flex', gap: 8 }}>
                {/* A running upload, clickable from anywhere (#119). */}
                <UploadIndicator />
                <StorageIndicator />
                <SegmentedControl
                    data={[
                        {
                            label: (
                                <Tooltip
                                    label={t('page.modeToggle.libraryTooltip', {
                                        defaultValue:
                                            'Browse and play the music already in your Sub-box library.',
                                    })}
                                    multiline
                                    openDelay={300}
                                    w={260}
                                >
                                    <span>
                                        {t('page.sidebar.library', {
                                            defaultValue: 'Library',
                                            postProcess: 'titleCase',
                                        })}
                                    </span>
                                </Tooltip>
                            ),
                            value: 'library',
                        },
                        {
                            label: (
                                <Tooltip
                                    label={
                                        uploadRunning
                                            ? t('page.modeToggle.syncRunningTooltip', {
                                                  defaultValue:
                                                      'An upload is running. Open Sync to see how it is getting on.',
                                              })
                                            : downloadRunning
                                              ? t('page.modeToggle.syncDownloadRunningTooltip', {
                                                    defaultValue:
                                                        'A download is running. Open Sync to see how it is getting on.',
                                                })
                                              : planning
                                                ? t('page.modeToggle.syncPlanningTooltip', {
                                                      defaultValue:
                                                          'Your download preview is being prepared. Open Sync to see it.',
                                                  })
                                                : t('page.modeToggle.syncTooltip', {
                                                      defaultValue:
                                                          'Move music between your DJ software and Sub-box. Upload tracks from Rekordbox or Serato, or download playlists back out as a Rekordbox XML or Serato crates.',
                                                  })
                                    }
                                    multiline
                                    openDelay={300}
                                    w={260}
                                >
                                    <span
                                        style={{
                                            alignItems: 'center',
                                            display: 'inline-flex',
                                            gap: 4,
                                        }}
                                    >
                                        {(uploadRunning || downloadRunning || planning) && (
                                            <Spinner size={10} />
                                        )}
                                        {t('page.sidebar.sync', {
                                            defaultValue: 'Sync',
                                            postProcess: 'titleCase',
                                        })}
                                    </span>
                                </Tooltip>
                            ),
                            value: 'sync',
                        },
                    ]}
                    onChange={(value) => setAppMode(value as AppMode)}
                    size="xs"
                    value={appMode}
                />
                <ActionIcon
                    aria-label={t('page.appMenu.help', { postProcess: 'sentenceCase' })}
                    data-testid="help-button"
                    icon="help"
                    onClick={openHelp}
                    size="sm"
                    tooltip={{
                        label: t('page.help.tooltip', {
                            defaultValue: 'Help: ask on Discord, or email Luke',
                        }),
                    }}
                    variant="subtle"
                />
            </div>
        </div>
    );
};
