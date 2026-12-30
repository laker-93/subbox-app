import { t } from 'i18next';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { useCreateWishlistItem } from '/@/renderer/features/wishlist/hooks/use-create-wishlist-item';
import { useCreateWishlistItemsBulk } from '/@/renderer/features/wishlist/hooks/use-create-wishlist-items-bulk';
import { useMatchMetadata } from '/@/renderer/features/wishlist/hooks/use-match-metadata';
import { useParseWishlistLink } from '/@/renderer/features/wishlist/hooks/use-parse-wishlist-link';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { closeAllModals, openModal } from '/@/shared/components/modal/modal';
import { ModalButton } from '/@/shared/components/modal/model-shared';
import { Stack } from '/@/shared/components/stack/stack';
import { TextInput } from '/@/shared/components/text-input/text-input';
import { toast } from '/@/shared/components/toast/toast';
import { useForm } from '/@/shared/hooks/use-form';
import { WishlistLinkMetadata } from '/@/shared/types/wishlist-types';

interface CreateWishlistFormValues {
    album: string;
    artist: string;
    link: string;
    title: string;
}

type LinkLookup = {
    result: Promise<WishlistLinkMetadata>;
    url: string;
};

const CreateWishlistForm = ({ onCancel }: { onCancel: () => void }) => {
    const { t } = useTranslation();
    const mutation = useCreateWishlistItem({});
    const bulkMutation = useCreateWishlistItemsBulk({});
    const parseLinkMutation = useParseWishlistLink({});
    const matchMutation = useMatchMetadata({});
    const lookupRef = useRef<LinkLookup | null>(null);
    // What the last link put in the fields, to tell it from what the user typed.
    const filledRef = useRef({ album: '', artist: '', title: '' });
    const openRef = useRef(true);

    useEffect(() => {
        openRef.current = true;
        return () => {
            openRef.current = false;
        };
    }, []);

    const form = useForm<CreateWishlistFormValues>({
        initialValues: {
            album: '',
            artist: '',
            link: '',
            title: '',
        },
        validate: {
            artist: (value, values) =>
                value.trim() || values.title.trim() || values.link.trim()
                    ? null
                    : t('form.createWishlistItem.needsArtistOrTitle', {
                          postProcess: 'sentenceCase',
                      }),
            title: (value, values) =>
                value.trim() || values.artist.trim() || values.link.trim()
                    ? null
                    : t('form.createWishlistItem.needsArtistOrTitle', {
                          postProcess: 'sentenceCase',
                      }),
        },
    });

    // A lookup takes seconds, so the user may have typed in the meantime: only an empty field,
    // or one an earlier link filled, is written to.
    const fillFields = (metadata: WishlistLinkMetadata) => {
        for (const field of ['album', 'artist', 'title'] as const) {
            const found = metadata.is_collection ? '' : (metadata[field] ?? '');
            const current = form.getValues()[field];
            if (current.trim() && current !== filledRef.current[field]) continue;
            form.setFieldValue(field, found);
            filledRef.current[field] = found;
        }
    };

    // One lookup per link, shared by leaving the field (for the auto-fill) and submitting,
    // which can come while it is still running, or without it: Enter never leaves the field.
    const resolveLink = (url: string): Promise<WishlistLinkMetadata> => {
        if (lookupRef.current?.url === url) return lookupRef.current.result;

        const lookup: LinkLookup = {
            result: parseLinkMutation.mutateAsync({ url }).then(
                (metadata) => {
                    if (lookupRef.current === lookup) fillFields(metadata);
                    return metadata;
                },
                (error: Error) => {
                    if (lookupRef.current === lookup) {
                        lookupRef.current = null;
                        form.setFieldError('link', error.message);
                    }
                    throw error;
                },
            ),
            url,
        };
        lookupRef.current = lookup;
        return lookup.result;
    };

    const handleLinkBlur = () => {
        const url = form.getValues().link.trim();
        // The field says what went wrong.
        if (url) resolveLink(url).catch(() => {});
    };

    // Runs the MusicBrainz matcher on the typed artist/title and fills in the result —
    // the same matcher pymix uses to refine parsed links, exposed for hand-entered text.
    const handleFindMatch = () => {
        const artist = form.values.artist.trim();
        const title = form.values.title.trim();

        // Both fields are needed: pymix refuses a partial pair (match_fields) rather than
        // inventing the missing one, so asking for the rest beats a request that can only
        // fail.
        if (!artist || !title) {
            toast.warn({
                message: t('form.matchMetadata.needsArtistAndTitle', {
                    postProcess: 'sentenceCase',
                }),
            });
            return;
        }

        matchMutation.mutate(
            { artist: artist || undefined, title: title || undefined },
            {
                onError: (error) => {
                    toast.error({
                        message: (error as Error).message,
                        title: t('error.genericError', { postProcess: 'sentenceCase' }) as string,
                    });
                },
                onSuccess: (match) => {
                    if (!match) {
                        toast.warn({
                            message: t('form.matchMetadata.noMatch', {
                                postProcess: 'sentenceCase',
                            }),
                        });
                        return;
                    }
                    form.setFieldValue('artist', match.artist);
                    form.setFieldValue('title', match.title);
                    if (match.album && !form.values.album.trim()) {
                        form.setFieldValue('album', match.album);
                    }
                    toast.success({
                        message: t('form.matchMetadata.applied', {
                            artist: match.artist,
                            title: match.title,
                        }) as string,
                    });
                },
            },
        );
    };

    const handleSubmit = form.onSubmit(async ({ link }) => {
        const url = link.trim();

        let metadata: undefined | WishlistLinkMetadata;
        if (url) {
            try {
                metadata = await resolveLink(url);
            } catch {
                return; // The field says what went wrong.
            }
            // Cancelled while it was looking.
            if (!openRef.current) return;
        }
        const values = form.getValues();

        if (metadata?.is_collection) {
            bulkMutation.mutate(
                {
                    items: metadata.tracks.map((track) => ({
                        album: track.album ?? undefined,
                        artist: track.artist,
                        bandcamp_url: track.bandcamp_url ?? undefined,
                        soundcloud_url: track.soundcloud_url ?? undefined,
                        title: track.title,
                        youtube_url: track.youtube_url ?? undefined,
                        youtube_video_id: track.youtube_video_id ?? undefined,
                    })),
                },
                {
                    onError: (error) => {
                        toast.error({
                            message: (error as Error).message,
                            title: t('error.genericError', {
                                postProcess: 'sentenceCase',
                            }) as string,
                        });
                    },
                    onSuccess: (data) => {
                        toast.success({
                            message: t('form.createWishlistItem.successCollection', {
                                count: data.items.length,
                            }) as string,
                        });
                        closeAllModals();
                    },
                },
            );
            return;
        }

        // Some links name only the title (Bandcamp's), and without both nothing can ever tell
        // that the track has arrived.
        const missing = (['artist', 'title'] as const).find((field) => !values[field].trim());
        if (url && missing) {
            form.setFieldError(
                missing,
                t('form.matchMetadata.needsArtistAndTitle', { postProcess: 'sentenceCase' }),
            );
            return;
        }

        mutation.mutate(
            {
                album: values.album || metadata?.album || undefined,
                artist: values.artist || metadata?.artist || '',
                bandcamp_url: metadata?.bandcamp_url ?? undefined,
                soundcloud_url: metadata?.soundcloud_url ?? undefined,
                title: values.title || metadata?.title || '',
                youtube_url: metadata?.youtube_url ?? undefined,
                youtube_video_id: metadata?.youtube_video_id ?? undefined,
            },
            {
                onError: (error) => {
                    toast.error({
                        message: (error as Error).message,
                        title: t('error.genericError', {
                            postProcess: 'sentenceCase',
                        }) as string,
                    });
                },
                onSuccess: () => {
                    closeAllModals();
                },
            },
        );
    });

    return (
        <form onSubmit={handleSubmit}>
            <Stack gap="md">
                <TextInput
                    description={t(
                        parseLinkMutation.isPending
                            ? 'form.createWishlistItem.lookingUpLink'
                            : 'form.createWishlistItem.linkDescription',
                        { postProcess: 'sentenceCase' },
                    )}
                    label={t('form.createWishlistItem.input', {
                        context: 'link',
                        postProcess: 'titleCase',
                    })}
                    {...form.getInputProps('link')}
                    onBlur={handleLinkBlur}
                />
                <TextInput
                    label={t('form.createWishlistItem.input', {
                        context: 'artist',
                        postProcess: 'titleCase',
                    })}
                    {...form.getInputProps('artist')}
                />
                <TextInput
                    label={t('form.createWishlistItem.input', {
                        context: 'title',
                        postProcess: 'titleCase',
                    })}
                    {...form.getInputProps('title')}
                />
                <TextInput
                    label={t('form.createWishlistItem.input', {
                        context: 'album',
                        postProcess: 'titleCase',
                    })}
                    {...form.getInputProps('album')}
                />
                <Group justify="space-between">
                    <Button
                        leftSection={<Icon icon="search" size="sm" />}
                        loading={matchMutation.isPending}
                        onClick={handleFindMatch}
                        variant="default"
                    >
                        {t('action.findMetadataMatch', { postProcess: 'sentenceCase' })}
                    </Button>
                    <Group>
                        <ModalButton onClick={onCancel} variant="subtle">
                            {t('common.cancel', { postProcess: 'sentenceCase' })}
                        </ModalButton>
                        <ModalButton
                            loading={
                                mutation.isPending ||
                                parseLinkMutation.isPending ||
                                bulkMutation.isPending
                            }
                            type="submit"
                            variant="filled"
                        >
                            {t('common.create', { postProcess: 'sentenceCase' })}
                        </ModalButton>
                    </Group>
                </Group>
            </Stack>
        </form>
    );
};

export const openCreateWishlistModal = () => {
    openModal({
        children: <CreateWishlistForm onCancel={closeAllModals} />,
        title: t('action.addToWishlist', { postProcess: 'titleCase' }) as string,
    });
};
