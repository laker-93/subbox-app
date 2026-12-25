import { Stack } from '/@/shared/components/stack/stack';
import { TextTitle } from '/@/shared/components/text-title/text-title';
import { Text } from '/@/shared/components/text/text';

interface RekordboxImportStepsProps {
    /** Where to start numbering, for a modal with steps of its own in front. */
    startAt?: number;
}

/**
 * The steps that turn a downloaded XML into tracks, cues and playlists in Rekordbox.
 *
 * These are a fact about Rekordbox, not about any one Sync screen. Each caller keeps its
 * own intro and any steps either side; this is the part that is always the same.
 *
 * The order matters. Import Playlist skips every track already in the collection, so on
 * its own it drops their new cues; Import To Collection on the tracks is what updates them
 * (measured on Rekordbox 7.3.0, #352).
 */
export const RekordboxImportSteps = ({ startAt = 1 }: RekordboxImportStepsProps) => (
    <>
        <Stack gap="xs">
            <TextTitle order={5}>{startAt}. Set up Rekordbox (first time only)</TextTitle>
            <Text size="sm">
                Open Rekordbox&apos;s Preferences. On the View tab, tick &quot;rekordbox xml&quot;
                under Layout. On the Advanced tab, find Imported Library under Database, click
                Browse and choose your .xml file.
            </Text>
        </Stack>
        <Stack gap="xs">
            <TextTitle order={5}>{startAt + 1}. Refresh the XML</TextTitle>
            <Text size="sm">
                In the sidebar on the left, click the refresh button next to rekordbox xml. Do this
                after every download, or Rekordbox shows the previous one.
            </Text>
        </Stack>
        <Stack gap="xs">
            <TextTitle order={5}>{startAt + 2}. Import the tracks and their cues</TextTitle>
            <Text size="sm">
                Under rekordbox xml, open Playlists and click your playlist. Select all its tracks,
                right-click them and choose Import To Collection. If Rekordbox asks whether to
                overwrite, choose yes. Don&apos;t skip this step: it is what updates the cues on
                tracks you already have.
            </Text>
        </Stack>
        <Stack gap="xs">
            <TextTitle order={5}>{startAt + 3}. Import the playlist</TextTitle>
            <Text size="sm">
                Right-click the playlist and choose Import Playlist to add it to your own playlists.
            </Text>
        </Stack>
        <Text c="dimmed" size="sm">
            Rekordbox keeps its own beat grid on tracks it already has. Importing an XML
            doesn&apos;t change it.
        </Text>
    </>
);
