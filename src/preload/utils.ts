import { ipcRenderer, IpcRendererEvent, webFrame } from 'electron';

import { disableAutoUpdates, isLinux, isMacOS, isWindows } from '../main/utils';

import { UpdateStatus } from '/@/shared/types/update-status';

const openItem = async (path: string) => {
    return ipcRenderer.invoke('open-item', path);
};

const openApplicationDirectory = async () => {
    return ipcRenderer.invoke('open-application-directory');
};

const playerErrorListener = (cb: (event: IpcRendererEvent, data: { code: number }) => void) => {
    ipcRenderer.on('player-error-listener', cb);
};

const mainMessageListener = (
    cb: (
        event: IpcRendererEvent,
        data: { message: string; type: 'error' | 'info' | 'success' | 'warning' },
    ) => void,
) => {
    ipcRenderer.on('toast-from-main', cb);
};

const logger = (
    cb: (
        event: IpcRendererEvent,
        data: {
            message: string;
            type: 'debug' | 'error' | 'info' | 'verbose' | 'warning';
        },
    ) => void,
) => {
    ipcRenderer.send('logger', cb);
};

const download = (url: string) => {
    ipcRenderer.send('download-url', url);
};

const checkForUpdates = (): Promise<{ updateAvailable: boolean; version?: string }> => {
    return ipcRenderer.invoke('app-check-for-updates');
};

const getUpdateStatus = (): Promise<UpdateStatus> => {
    return ipcRenderer.invoke('app-get-update-status');
};

const installUpdate = () => {
    ipcRenderer.send('app-install-update');
};

// Returns its own unsubscribe: a listener handed across the context bridge arrives as a
// new proxy each call, so removeListener(channel, sameFunction) would never match it.
const onUpdateStatus = (cb: (status: UpdateStatus) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, status: UpdateStatus) => cb(status);
    ipcRenderer.on('update-status', listener);
    return () => {
        ipcRenderer.removeListener('update-status', listener);
    };
};

const forceGarbageCollection = (): boolean => {
    try {
        if (typeof global.gc === 'function') {
            global.gc();
            webFrame.clearCache();
            return true;
        }
        if (typeof window.gc === 'function') {
            window.gc();
            webFrame.clearCache();
            return true;
        }
        return false;
    } catch {
        return false;
    }
};

const rendererOpenSettings = (cb: (event: IpcRendererEvent) => void) => {
    ipcRenderer.on('renderer-open-settings', cb);
};

export const utils = {
    checkForUpdates,
    disableAutoUpdates,
    download,
    forceGarbageCollection,
    getUpdateStatus,
    installUpdate,
    isLinux,
    isMacOS,
    isWindows,
    logger,
    mainMessageListener,
    onUpdateStatus,
    openApplicationDirectory,
    openItem,
    playerErrorListener,
    rendererOpenSettings,
};

export type Utils = typeof utils;
