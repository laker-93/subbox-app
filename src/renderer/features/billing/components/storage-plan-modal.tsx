import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { PymixBillingError, PymixController } from '/@/renderer/api/pymix/pymix-controller';
import { urlConfig } from '/@/renderer/config/url-config';
import { StorageUsage } from '/@/renderer/features/billing/components/storage-usage';
import {
    useBillingPlan,
    useBillingPreview,
    useChangePlan,
    useRefreshPlan,
} from '/@/renderer/features/billing/hooks/use-billing';
import {
    closeStoragePlan,
    useStoragePlanStore,
} from '/@/renderer/features/billing/store/storage-plan-store';
import { formatPrice, openWhenReady } from '/@/renderer/features/billing/utils';
import { ContactLine } from '/@/renderer/features/help/components/contact';
import { storageLabel } from '/@/renderer/features/signup/hooks/use-signup';
import { BillingPlan } from '/@/shared/api/pymix/pymix-types';
import { Button } from '/@/shared/components/button/button';
import { Modal } from '/@/shared/components/modal/modal';
import { Slider } from '/@/shared/components/slider/slider';
import { Stack } from '/@/shared/components/stack/stack';
import { TextTitle } from '/@/shared/components/text-title/text-title';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';

// How often to look for a payment being made in the browser.
const WAITING_POLL_MS = 4000;

const useErrorText = () => {
    const { t } = useTranslation();
    return (error: unknown): string => {
        switch (error instanceof PymixBillingError ? error.code : null) {
            case 'already_subscribed':
                return t('page.billing.errorAlreadySubscribed', {
                    defaultValue: 'You already have a plan. Close this and open it again.',
                });
            case 'card_declined':
                return t('page.billing.errorCardDeclined', {
                    defaultValue:
                        'Your card was declined, so nothing changed. Update it under Billing, then try again.',
                });
            case 'checkout_in_progress':
                return t('page.billing.errorCheckoutInProgress', {
                    defaultValue: 'A payment is already going through. Try again in a minute.',
                });
            case 'no_room':
                return t('page.billing.errorNoRoom', {
                    defaultValue:
                        "We don't have room for that size right now. Try a smaller one, or ask for it below.",
                });
            default:
                return t('page.billing.errorGeneric', {
                    defaultValue: "That didn't work, and you haven't been charged. Try again.",
                });
        }
    };
};

export const StoragePlanModal = () => {
    const opened = useStoragePlanStore((s) => s.opened);
    return (
        <Modal
            handlers={{ close: closeStoragePlan, open: () => {}, toggle: closeStoragePlan }}
            opened={opened}
            size="sm"
            withCloseButton={false}
        >
            <StoragePlan />
        </Modal>
    );
};

const StoragePlan = () => {
    const { t } = useTranslation();
    // The size on sale when the user was sent to a payment page; the plan is polled until it
    // differs.
    const [waitingFrom, setWaitingFrom] = useState<null | number>(null);
    const { data: plan, isError } = useBillingPlan({
        refetchInterval: waitingFrom === null ? false : WAITING_POLL_MS,
    });
    const refresh = useRefreshPlan();

    // Another device, or Stripe's own pages, may have changed it since.
    const refreshed = useRef(false);
    useEffect(() => {
        if (refreshed.current) return;
        refreshed.current = true;
        refresh();
    }, [refresh]);

    useEffect(() => {
        if (waitingFrom === null || !plan || plan.blocks === waitingFrom) return;
        setWaitingFrom(null);
        refresh();
        toast.success({
            message: t('page.billing.done', {
                defaultValue: 'You now have {{storage}} of storage.',
                storage: storageLabel(plan.max_library_size),
            }),
        });
    }, [plan, refresh, t, waitingFrom]);

    return (
        <Stack data-testid="storage-plan" gap="md" p="md">
            <TextTitle order={4}>
                {t('page.billing.storage', { defaultValue: 'Storage' })}
            </TextTitle>
            {plan ? (
                <>
                    <StorageUsage plan={plan} />
                    {waitingFrom === null ? (
                        <PlanChoice
                            // A plan that changed elsewhere starts the slider over.
                            key={`${plan.blocks}-${plan.next_blocks}`}
                            onPaying={() => setWaitingFrom(plan.blocks)}
                            plan={plan}
                        />
                    ) : (
                        <>
                            <Text data-testid="storage-plan-waiting" size="sm">
                                {t('page.billing.waiting', {
                                    defaultValue:
                                        'Finish paying in your browser. This updates by itself once the payment goes through.',
                                })}
                            </Text>
                            <Button
                                fullWidth
                                onClick={() => setWaitingFrom(null)}
                                variant="default"
                            >
                                {t('page.billing.chooseAgain', {
                                    defaultValue: 'Choose a different size',
                                })}
                            </Button>
                        </>
                    )}
                </>
            ) : (
                <Text isMuted size="sm">
                    {isError
                        ? t('page.billing.loadFailed', {
                              defaultValue: "Couldn't load your plan. Try again in a moment.",
                          })
                        : t('common.loading', { defaultValue: 'Loading…' })}
                </Text>
            )}
            <ContactLine about="Storage plan" ta="center" />
            <Button fullWidth onClick={closeStoragePlan} variant="subtle">
                {t('common.close', { defaultValue: 'Close', postProcess: 'titleCase' })}
            </Button>
        </Stack>
    );
};

const PlanChoice = ({ onPaying, plan }: { onPaying: () => void; plan: BillingPlan }) => {
    const { t } = useTranslation();
    const errorText = useErrorText();
    const refresh = useRefreshPlan();
    const change = useChangePlan();
    const [error, setError] = useState<null | string>(null);
    const [opening, setOpening] = useState(false);

    const hasPlan = plan.blocks > 0;
    const pastDue = plan.status === 'past_due';
    const ending = hasPlan && plan.next_blocks === 0;
    // Going down, or back up to what is already paid for, always fits.
    const largest = Math.max(plan.available_blocks, plan.blocks);
    const sizesOpen = !pastDue && !ending && largest >= plan.min_blocks;

    const [blocks, setBlocks] = useState(() => {
        if (hasPlan) return Math.max(plan.next_blocks, plan.min_blocks);
        // The smallest that holds what they have with room to add to it.
        const roomy = Math.ceil((plan.used_bytes * 1.5) / plan.block_bytes);
        return Math.min(Math.max(roomy, plan.min_blocks), largest);
    });
    // The slider moves many times a second; ask for the cost of where it stops.
    const [settledBlocks, setSettledBlocks] = useState(blocks);

    const changed = hasPlan && blocks !== plan.next_blocks;
    const preview = useBillingPreview(
        settledBlocks,
        sizesOpen && changed && settledBlocks === blocks,
    );

    const size = (n: number) => storageLabel(n * plan.block_bytes);
    const date = (at: number) =>
        new Date(at * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'long' });
    const price = (amount: number) => formatPrice(amount, plan.currency);
    const monthly = t('page.billing.monthly', {
        defaultValue: '{{price}} a month',
        price: price(blocks * plan.block_price),
    });

    const open = async (getUrl: () => Promise<null | string>, paying: boolean) => {
        setError(null);
        setOpening(true);
        try {
            if ((await openWhenReady(getUrl)) && paying) onPaying();
        } catch (ex) {
            setError(errorText(ex));
        } finally {
            setOpening(false);
        }
    };

    const startPlan = () =>
        open(() => PymixController.billingCheckout({ baseUrl: urlConfig.pymix, blocks }), true);

    const changePlan = async () => {
        setError(null);
        try {
            const payUrl = await change.mutateAsync(blocks);
            if (payUrl) {
                setPayUrl(payUrl);
                return;
            }
            toast.success({
                message:
                    blocks > plan.blocks
                        ? t('page.billing.done', {
                              defaultValue: 'You now have {{storage}} of storage.',
                              storage: size(blocks),
                          })
                        : t('page.billing.doneLater', {
                              date: date(plan.period_end ?? 0),
                              defaultValue: 'From {{date}} your plan is {{storage}}.',
                              storage: size(blocks),
                          }),
            });
            await refresh();
        } catch (ex) {
            setError(errorText(ex));
        }
    };
    // The card needs the user: a button, since a browser won't open a tab this long after the
    // click.
    const [payUrl, setPayUrl] = useState<null | string>(null);

    const billingButton = (
        <Button
            data-testid="storage-plan-billing"
            fullWidth
            loading={opening}
            onClick={() =>
                open(() => PymixController.billingPortal({ baseUrl: urlConfig.pymix }), false)
            }
            variant={pastDue || ending ? 'filled' : 'default'}
        >
            {ending
                ? t('page.billing.resume', { defaultValue: 'Keep my plan' })
                : pastDue
                  ? t('page.billing.updateCard', { defaultValue: 'Update my card' })
                  : t('page.billing.billing', {
                        defaultValue: 'Billing: card, invoices, cancel',
                    })}
        </Button>
    );

    if (payUrl) {
        return (
            <>
                <Text size="sm">
                    {t('page.billing.needsYou', {
                        defaultValue:
                            "Your bank didn't take the payment straight away. Finish it on Stripe's page and your new size starts.",
                    })}
                </Text>
                <Button
                    data-testid="storage-plan-finish-paying"
                    fullWidth
                    onClick={() => {
                        window.open(payUrl, '_blank', 'noopener');
                        onPaying();
                    }}
                    variant="filled"
                >
                    {t('page.billing.finishPaying', { defaultValue: 'Finish paying' })}
                </Button>
            </>
        );
    }

    return (
        <>
            {hasPlan && (
                <Text data-testid="storage-plan-current" size="sm">
                    {pastDue
                        ? t('page.billing.pastDue', {
                              defaultValue:
                                  "Your last payment didn't go through. Update your card to keep your {{storage}}.",
                              storage: size(plan.blocks),
                          })
                        : ending
                          ? t('page.billing.ending', {
                                date: date(plan.period_end ?? 0),
                                defaultValue:
                                    'Your {{storage}} plan ends on {{date}}. After that you have {{free}}: your music stays, but you can’t upload while you’re over it.',
                                free: storageLabel(plan.granted_library_size),
                                storage: size(plan.blocks),
                            })
                          : plan.next_blocks < plan.blocks
                            ? t('page.billing.shrinking', {
                                  date: date(plan.period_end ?? 0),
                                  defaultValue:
                                      'Your plan is {{storage}} until {{date}}, then {{next}}.',
                                  next: size(plan.next_blocks),
                                  storage: size(plan.blocks),
                              })
                            : t('page.billing.current', {
                                  date: date(plan.period_end ?? 0),
                                  defaultValue: 'Your plan is {{storage}}. It renews on {{date}}.',
                                  storage: size(plan.blocks),
                              })}
                </Text>
            )}
            {sizesOpen && (
                <Stack gap="xs">
                    <Text data-testid="storage-plan-size" fw={600}>
                        {size(blocks)} · {monthly}
                    </Text>
                    {largest > plan.min_blocks && (
                        <Slider
                            aria-label={t('page.billing.size', { defaultValue: 'Storage size' })}
                            label={null}
                            max={largest}
                            min={plan.min_blocks}
                            onChange={(value) => {
                                setBlocks(value);
                                setError(null);
                            }}
                            onChangeEnd={setSettledBlocks}
                            step={1}
                            value={blocks}
                        />
                    )}
                    {largest < plan.max_blocks && (
                        <Text isMuted size="sm">
                            {t('page.billing.largest', {
                                defaultValue:
                                    'We have room for up to {{storage}} right now. Need more? Ask us on Discord.',
                                storage: size(largest),
                            })}
                        </Text>
                    )}
                    {blocks * plan.block_bytes < plan.used_bytes && (
                        <Text c="orange" size="sm">
                            {t('page.billing.tooSmall', {
                                defaultValue:
                                    'You use more than this. Your music stays, but you can’t upload until you’re under it.',
                            })}
                        </Text>
                    )}
                    {changed && preview.data && (
                        <Text data-testid="storage-plan-cost" size="sm">
                            {preview.data.applies_at === null
                                ? t('page.billing.costNow', {
                                      defaultValue:
                                          '{{now}} now for the rest of this month, then {{monthly}} a month.',
                                      monthly: price(preview.data.monthly),
                                      now: price(preview.data.due_now),
                                  })
                                : t('page.billing.costLater', {
                                      date: date(preview.data.applies_at),
                                      defaultValue:
                                          'Nothing now, then {{monthly}} a month from {{date}}.',
                                      monthly: price(preview.data.monthly),
                                  })}
                        </Text>
                    )}
                </Stack>
            )}
            {(error || (changed && preview.isError)) && (
                <Text c="red" data-testid="storage-plan-error" size="sm">
                    {error ?? errorText(preview.error)}
                </Text>
            )}
            {sizesOpen &&
                (hasPlan ? (
                    changed && (
                        <Button
                            data-testid="storage-plan-change"
                            disabled={!preview.data}
                            fullWidth
                            loading={change.isPending}
                            onClick={changePlan}
                            variant="filled"
                        >
                            {t('page.billing.changeTo', {
                                defaultValue: 'Change to {{storage}}',
                                storage: size(blocks),
                            })}
                        </Button>
                    )
                ) : (
                    <>
                        <Button
                            data-testid="storage-plan-buy"
                            fullWidth
                            loading={opening}
                            onClick={startPlan}
                            variant="filled"
                        >
                            {t('page.billing.buy', { defaultValue: 'Continue to payment' })}
                        </Button>
                        <Text isMuted size="xs">
                            {t('page.billing.smallPrint', {
                                defaultValue:
                                    'Paid monthly by card through Stripe. Change or cancel any time.',
                            })}
                        </Text>
                    </>
                ))}
            {hasPlan && billingButton}
        </>
    );
};
