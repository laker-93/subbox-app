import isElectron from 'is-electron';

export const formatPrice = (amount: number, currency: string): string =>
    new Intl.NumberFormat(undefined, {
        currency: currency.toUpperCase(),
        minimumFractionDigits: amount % 100 === 0 ? 0 : 2,
        style: 'currency',
    }).format(amount / 100);

/**
 * Open a page whose address has to be asked for first. A browser only allows a new tab during
 * the click itself, so there the tab is opened empty and sent on. The desktop app hands every
 * new window to the system browser, so it must wait for the address.
 */
export const openWhenReady = async (getUrl: () => Promise<null | string>): Promise<boolean> => {
    const tab = isElectron() ? null : window.open('', '_blank');
    try {
        const url = await getUrl();
        if (!url) {
            tab?.close();
            return false;
        }
        if (tab) {
            tab.opener = null;
            tab.location.href = url;
        } else if (isElectron()) {
            window.open(url, '_blank');
        } else {
            // The new tab was blocked.
            window.location.href = url;
        }
        return true;
    } catch (error) {
        tab?.close();
        throw error;
    }
};
