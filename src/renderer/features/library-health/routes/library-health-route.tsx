import { ComponentType } from 'react';
import { useTranslation } from 'react-i18next';

import { PageHeader } from '/@/renderer/components/page-header/page-header';
import { MissingArtworkRow } from '/@/renderer/features/metadata-edit/components/missing-artwork-row';
import { useLibraryHealth } from '/@/renderer/features/metadata-edit/hooks/use-suggestions';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { LibraryHeaderBar } from '/@/renderer/features/shared/components/library-header-bar';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { Flex } from '/@/shared/components/flex/flex';
import { ScrollArea } from '/@/shared/components/scroll-area/scroll-area';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';

// Subbox-only: Library → Health (subbox-app#380, design-dj-ui.md §5.4). A list of issue
// types, each a row with a count and a way to review it (health-row.tsx). Missing artwork
// is the first row; a later issue type is one more entry in HEALTH_ROWS.

const HEALTH_ROWS: { Component: ComponentType; id: string }[] = [
    { Component: MissingArtworkRow, id: 'missing-artwork' },
];

const LibraryHealthRoute = () => {
    const { t } = useTranslation();
    const health = useLibraryHealth();

    return (
        <AnimatedPage>
            <PageHeader>
                <Flex justify="space-between" w="100%">
                    <LibraryHeaderBar ignoreMaxWidth>
                        <LibraryHeaderBar.Title>
                            {t('page.libraryHealth.title', { postProcess: 'titleCase' })}
                        </LibraryHeaderBar.Title>
                    </LibraryHeaderBar>
                </Flex>
            </PageHeader>
            <ScrollArea>
                <Stack gap="sm" p="md">
                    <Text isMuted size="sm">
                        {t('page.libraryHealth.explainer')}
                    </Text>
                    {health.isPending && <Spinner container />}
                    {health.isError && <Text isMuted>{t('page.libraryHealth.unavailable')}</Text>}
                    {health.isSuccess && health.data === null && (
                        <Text isMuted>{t('page.libraryHealth.unsupported')}</Text>
                    )}
                    {health.data && HEALTH_ROWS.map(({ Component, id }) => <Component key={id} />)}
                </Stack>
            </ScrollArea>
        </AnimatedPage>
    );
};

const LibraryHealthRouteWithBoundary = () => (
    <PageErrorBoundary>
        <LibraryHealthRoute />
    </PageErrorBoundary>
);

export default LibraryHealthRouteWithBoundary;
