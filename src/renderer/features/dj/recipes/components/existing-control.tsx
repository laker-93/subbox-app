import { useTranslation } from 'react-i18next';

import { RecipeExisting } from '/@/shared/api/pymix/pymix-types';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';

/** What a run does about cues a track already has. */
export const ExistingControl = ({
    disabled,
    onChange,
    value,
}: {
    disabled?: boolean;
    onChange: (value: RecipeExisting) => void;
    value: RecipeExisting;
}) => {
    const { t } = useTranslation();
    return (
        <Stack align="flex-start" gap={4}>
            <SegmentedControl
                aria-label={t('page.autoCues.existing')}
                data={[
                    { label: t('page.autoCues.existingFill'), value: 'fill' },
                    { label: t('page.autoCues.existingSkip'), value: 'skip_track' },
                    { label: t('page.autoCues.existingReplace'), value: 'replace' },
                ]}
                disabled={disabled}
                onChange={(v) => onChange(v as RecipeExisting)}
                size="xs"
                value={value}
            />
            <Text isMuted size="xs">
                {t(`page.autoCues.existingHint.${value}`)}
            </Text>
        </Stack>
    );
};
