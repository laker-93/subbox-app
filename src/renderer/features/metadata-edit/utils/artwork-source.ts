import i18n from '/@/i18n/i18n';
import { ArtworkSource } from '/@/renderer/api/pymix/pymix-controller';

// Turning what the user gave us (a picked file, the clipboard, a drop, a typed URL)
// into an ArtworkSource, or the reason it can't be one. Browser APIs only: this runs in
// the web player as well as Electron.

/** pymix's limit on an uploaded image (it 413s above it). Checked here to skip the trip. */
export const MAX_ARTWORK_BYTES = 5 * 1024 * 1024;

export const ACCEPTED_IMAGE_TYPES = ['image/jpeg', 'image/png'];

export type SourceOrError = { error: string } | { source: ArtworkSource };

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;

export const sourceFromFile = (file: Blob, filename?: string): SourceOrError => {
    // An empty type (some drags, some OSes) is left for pymix to judge from the bytes.
    if (file.type && !ACCEPTED_IMAGE_TYPES.includes(file.type)) {
        return { error: t('page.artworkEdit.errorType') };
    }
    if (file.size > MAX_ARTWORK_BYTES) {
        return { error: t('page.artworkEdit.errorTooLarge') };
    }
    return { source: { file, filename, kind: 'file' } };
};

export const isHttpUrl = (text: string) => {
    try {
        const url = new URL(text.trim());
        return url.protocol === 'http:' || url.protocol === 'https:';
    } catch {
        return false;
    }
};

export const sourceFromUrl = (text: string): SourceOrError =>
    isHttpUrl(text)
        ? { source: { kind: 'url', url: text.trim() } }
        : { error: t('page.artworkEdit.errorUrl') };

const imageFrom = (files: FileList | null | undefined): File | null =>
    Array.from(files ?? []).find((f) => f.type.startsWith('image/') || !f.type) ?? null;

/** A paste event (Ctrl/Cmd+V): an image, else a URL in the text, else null. */
export const sourceFromClipboardData = (data: DataTransfer | null): null | SourceOrError => {
    if (!data) return null;
    const file = imageFrom(data.files);
    if (file) return sourceFromFile(file, file.name || 'pasted');
    const text = data.getData('text/plain');
    if (text && isHttpUrl(text)) return sourceFromUrl(text);
    return null;
};

/** A drop: a file, or an image dragged from a web page (its URL). */
export const sourceFromDrop = (data: DataTransfer): null | SourceOrError => {
    const file = imageFrom(data.files);
    if (file) return sourceFromFile(file, file.name);
    const uri = data
        .getData('text/uri-list')
        .split('\n')
        .map((l) => l.trim())
        .find((l) => l && !l.startsWith('#'));
    const text = uri || data.getData('text/plain');
    if (text && isHttpUrl(text)) return sourceFromUrl(text);
    return null;
};

/**
 * The Paste button. The async clipboard API needs a user gesture and, in a browser,
 * permission; when it's refused the user is told to press Ctrl/Cmd+V instead, which the
 * editor also listens for.
 */
export const sourceFromClipboard = async (): Promise<SourceOrError> => {
    if (!navigator.clipboard?.read) {
        return { error: t('page.artworkEdit.errorPasteUnsupported') };
    }
    let items: ClipboardItems;
    try {
        items = await navigator.clipboard.read();
    } catch {
        return { error: t('page.artworkEdit.errorPasteUnsupported') };
    }
    for (const item of items) {
        const type = item.types.find((ty) => ty.startsWith('image/'));
        if (type) {
            const blob = await item.getType(type);
            return sourceFromFile(blob, `pasted.${type === 'image/png' ? 'png' : 'jpg'}`);
        }
    }
    for (const item of items) {
        if (item.types.includes('text/plain')) {
            const text = await (await item.getType('text/plain')).text();
            if (isHttpUrl(text)) return sourceFromUrl(text);
        }
    }
    return { error: t('page.artworkEdit.errorPasteEmpty') };
};

/** Whether a paste event is meant for a text field rather than the cover. */
export const isTypingTarget = (target: EventTarget | null) => {
    const el = target as HTMLElement | null;
    if (!el) return false;
    return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable;
};
