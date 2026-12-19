// What made an edit, in words (FileEdit.source, design-metadata-editing.md §4.2). pymix
// records a removal as `user_upload` with provenance `{action: "remove"}` (pymix#393).
export const artworkSourceLabel = (
    source: string,
    t: (key: string) => string,
    provenance?: null | Record<string, unknown>,
): string => {
    if (provenance?.action === 'remove') return t('page.artworkEdit.sourceRemoved');
    const kind = source.split(':')[0];
    switch (kind) {
        case 'local':
            return t('page.artworkEdit.sourceLocal');
        case 'rekordbox':
            return t('page.artworkEdit.sourceRekordbox');
        case 'revert':
            return t('page.artworkEdit.sourceRevert');
        case 'suggestion':
            return t('page.artworkEdit.sourceSuggestion');
        case 'user_upload':
            return t('page.artworkEdit.sourceUpload');
        case 'user_url':
            return t('page.artworkEdit.sourceUrl');
        default:
            return source;
    }
};
