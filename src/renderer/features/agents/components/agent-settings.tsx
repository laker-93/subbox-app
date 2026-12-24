import { closeAllModals, openModal } from '@mantine/modals';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import i18n from '/@/i18n/i18n';
import {
    useAgentChanges,
    useAgentTokens,
    useCreateAgentToken,
    useRevokeAgentToken,
    useUndoAgentChange,
} from '/@/renderer/features/agents/hooks/use-agents';
import { formatDateRelative } from '/@/renderer/utils/format';
import { AgentToken } from '/@/shared/api/pymix/pymix-types';
import { Button } from '/@/shared/components/button/button';
import { CopyButton } from '/@/shared/components/copy-button/copy-button';
import { Group } from '/@/shared/components/group/group';
import { ConfirmModal } from '/@/shared/components/modal/modal';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Stack } from '/@/shared/components/stack/stack';
import { TextInput } from '/@/shared/components/text-input/text-input';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';

// Subbox-only: Settings → AI agents (subbox-workspace design-mcp.md). Stage 1: the user
// makes a token here and pastes it into their assistant; OAuth replaces that in stage 3.

const CHANGES_SHOWN = 5;

const showFailure = () => toast.error({ message: i18n.t('page.agents.failed') as string });
const when = (seconds: number) => formatDateRelative(new Date(seconds * 1000).toISOString());

const CopyField = ({ label, value }: { label: string; value: string }) => {
    const { t } = useTranslation();
    return (
        <Group align="flex-end" wrap="nowrap">
            <TextInput label={label} readOnly style={{ flex: 1 }} value={value} />
            <CopyButton value={value}>
                {({ copied, copy }) => (
                    <Button aria-label={`Copy ${label}`} onClick={copy} variant="default">
                        {copied
                            ? t('page.agents.copied')
                            : t('common.copy', { postProcess: 'sentenceCase' })}
                    </Button>
                )}
            </CopyButton>
        </Group>
    );
};

const ConnectAgent = ({ url }: { url: string }) => {
    const { t } = useTranslation();
    const [label, setLabel] = useState('');
    const [scope, setScope] = useState<'read' | 'write'>('read');
    const create = useCreateAgentToken();

    if (create.data) {
        return (
            <Stack>
                <Text>{t('page.agents.howTo')}</Text>
                <CopyField label={t('page.agents.address')} value={url} />
                <CopyField
                    label={t('page.agents.tokenHeader')}
                    value={`Bearer ${create.data.token}`}
                />
                <Text isMuted size="sm">
                    {t('page.agents.tokenOnce')}
                </Text>
                <Group justify="flex-end">
                    <Button onClick={() => closeAllModals()} variant="filled">
                        {t('page.agents.close')}
                    </Button>
                </Group>
            </Stack>
        );
    }

    return (
        <form
            onSubmit={(e) => {
                e.preventDefault();
                create.mutate({ label: label.trim(), scope }, { onError: showFailure });
            }}
        >
            <Stack>
                <TextInput
                    data-autofocus
                    label={t('page.agents.name')}
                    maxLength={100}
                    onChange={(e) => setLabel(e.currentTarget.value)}
                    placeholder={t('page.agents.namePlaceholder')}
                    value={label}
                />
                <Text size="sm">{t('page.agents.access')}</Text>
                <SegmentedControl
                    data={[
                        { label: t('page.agents.accessRead'), value: 'read' },
                        { label: t('page.agents.accessWrite'), value: 'write' },
                    ]}
                    onChange={(value) => setScope(value as 'read' | 'write')}
                    value={scope}
                />
                <Group justify="flex-end">
                    <Button
                        disabled={!label.trim()}
                        loading={create.isPending}
                        type="submit"
                        variant="filled"
                    >
                        {t('page.agents.create')}
                    </Button>
                </Group>
            </Stack>
        </form>
    );
};

const RevokeAgent = ({ agent }: { agent: AgentToken }) => {
    const { t } = useTranslation();
    const revoke = useRevokeAgentToken();
    return (
        <ConfirmModal
            labels={{ confirm: t('page.agents.revoke') }}
            loading={revoke.isPending}
            onConfirm={() =>
                revoke.mutate(agent.token_id, {
                    onError: showFailure,
                    onSuccess: () => closeAllModals(),
                })
            }
        >
            <Text>{t('page.agents.confirmRevoke', { name: agent.label })}</Text>
        </ConfirmModal>
    );
};

export const AgentSettings = () => {
    const { t } = useTranslation();
    const { data } = useAgentTokens();
    const changes = useAgentChanges({ enabled: Boolean(data) });
    const undo = useUndoAgentChange();
    if (!data) return null;

    return (
        <Stack gap="md">
            <Group justify="space-between" wrap="nowrap">
                <Stack gap="xs">
                    <Text isNoSelect size="md">
                        {t('page.agents.title')}
                    </Text>
                    <Text isMuted size="sm">
                        {t('page.agents.description')}
                    </Text>
                </Stack>
                <Button
                    flex="0 0 auto"
                    onClick={() =>
                        openModal({
                            children: <ConnectAgent url={data.url} />,
                            title: t('page.agents.connect'),
                        })
                    }
                    variant="default"
                >
                    {t('page.agents.connect')}
                </Button>
            </Group>
            {data.tokens.map((agent) => (
                <Group justify="space-between" key={agent.token_id} px="xl" wrap="nowrap">
                    <Stack gap={0}>
                        <Text>{agent.label}</Text>
                        <Text isMuted size="sm">
                            {agent.scope === 'write'
                                ? t('page.agents.accessWrite')
                                : t('page.agents.accessRead')}
                            {' · '}
                            {agent.last_used_at
                                ? t('page.agents.lastUsed', { when: when(agent.last_used_at) })
                                : t('page.agents.neverUsed')}
                        </Text>
                    </Stack>
                    <Button
                        aria-label={`${t('page.agents.revoke')} ${agent.label}`}
                        onClick={() =>
                            openModal({
                                children: <RevokeAgent agent={agent} />,
                                title: t('page.agents.revoke'),
                            })
                        }
                        variant="subtle"
                    >
                        {t('page.agents.revoke')}
                    </Button>
                </Group>
            ))}
            {Boolean(changes.data?.length) && (
                <Stack gap="xs" px="xl">
                    <Text isMuted size="sm">
                        {t('page.agents.changes')}
                    </Text>
                    {changes.data?.slice(0, CHANGES_SHOWN).map((change) => (
                        <Group justify="space-between" key={change.change_id} wrap="nowrap">
                            <Text size="sm">
                                {change.summary}
                                {' · '}
                                {[change.agent, when(change.created_at)]
                                    .filter(Boolean)
                                    .join(' · ')}
                            </Text>
                            {change.undone_at || change.playlist_deleted ? (
                                <Text isMuted size="sm">
                                    {change.undone_at
                                        ? t('page.agents.undone')
                                        : t('page.agents.playlistDeleted')}
                                </Text>
                            ) : (
                                <Button
                                    aria-label={`${t('page.agents.undo')}: ${change.summary}`}
                                    loading={undo.isPending && undo.variables === change.change_id}
                                    onClick={() =>
                                        undo.mutate(change.change_id, {
                                            onError: showFailure,
                                            onSuccess: (outcome) =>
                                                outcome === 'changed' &&
                                                toast.error({
                                                    message: t('page.agents.changed'),
                                                }),
                                        })
                                    }
                                    size="compact-sm"
                                    variant="subtle"
                                >
                                    {t('page.agents.undo')}
                                </Button>
                            )}
                        </Group>
                    ))}
                </Stack>
            )}
        </Stack>
    );
};
