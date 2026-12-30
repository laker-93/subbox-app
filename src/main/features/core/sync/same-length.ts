/** Rekordbox has whole seconds, and two readers of one file can differ by a fraction. */
const SAME_LENGTH_S = 2;

/**
 * Whether a file isn't the library's track but another recording of the same name (a radio
 * edit and the long version, say): neither of the lengths known for it is the library's.
 *
 * `listed` is what the DJ app says. `measure` reads the file, and only when that disagrees:
 * an MP3 with no length in its header is one length to Rekordbox and another to the server,
 * which reads files as we do. With nothing to compare, the name stands.
 */
export function isAnotherRecording(
    librarySeconds: null | number | undefined,
    listed: null | number,
    measure: () => null | number,
): boolean {
    if (!librarySeconds) return false;
    const differs = (seconds: number) => Math.abs(seconds - librarySeconds) > SAME_LENGTH_S;
    if (listed && !differs(listed)) return false;
    const measured = measure();
    return measured ? differs(measured) : !!listed;
}
