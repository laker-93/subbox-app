// What made an edit, in words (FileEdit.source, design-metadata-editing.md §4.2).
export const artworkSourceLabel = (source: string, t: (key: string) => string): string => {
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
