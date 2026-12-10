import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { GridProgress } from '/@/renderer/features/dj/corrections/components/grid-progress';
import { useBeatsProgress } from '/@/renderer/features/dj/corrections/hooks/use-beats-progress';
import {
    useGridCheckProgress,
    useGridCorrections,
} from '/@/renderer/features/dj/corrections/hooks/use-grid-corrections';
import { useDjMode } from '/@/renderer/features/dj/hooks/use-dj-mode';
import { AppRoute } from '/@/renderer/router/routes';
import { useSetAppMode } from '/@/renderer/store';
import { Button } from '/@/shared/components/button/button';
import { Paper } from '/@/shared/components/paper/paper';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';

// Subbox-only: on an upload's done screen, where the grid checks it set off can be
// followed (subbox-workspace#119): the beats found on this computer, then the grids checked,
// as X of N, and a way to Grid fixes. Only in DJ mode, and only from a pymix that has them.
export const GridFixesNote = ({ align = 'center' }: { align?: 'center' | 'start' }) => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const setAppMode = useSetAppMode();
    const djMode = useDjMode();
    const corrections = useGridCorrections({ enabled: djMode.enabled });
    const checks = useGridCheckProgress(corrections.data);
    const beats = useBeatsProgress();
    if (!djMode.enabled || !corrections.data) return null;
    const finished = checks.state === 'done' && !beats.running;
    // While it runs, the progress says what's happening; the note covers a run it can't see.
    const working = beats.running || checks.state === 'checking' || checks.state === 'starting';

    return (
        <Paper data-testid="grid-fixes-note" p="md" w="100%" withBorder>
            <Stack align={align === 'center' ? 'center' : 'flex-start'} gap="sm">
                {!working && !finished && (
                    <Text size="sm" ta={align === 'center' ? 'center' : undefined}>
                        {t('page.gridFixes.uploadNote')}
                    </Text>
                )}
                <GridProgress />
                {/* The done screen is in Sync, which shows no routes: go to the library first. */}
                <Button
                    onClick={() => {
                        setAppMode('library');
                        navigate(AppRoute.DJ_GRID_FIXES);
                    }}
                    size="xs"
                    variant="outline"
                >
                    {t('page.gridFixes.open', { postProcess: 'sentenceCase' })}
                </Button>
            </Stack>
        </Paper>
    );
};
