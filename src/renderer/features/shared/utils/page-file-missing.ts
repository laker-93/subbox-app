/**
 * Whether an error is the browser failing to fetch a page's own code. A web tab left open across a
 * release asks for files the release replaced, and gets index.html back. Each browser words it
 * its own way: Chrome, Firefox, Safari (twice), then Vite for a stylesheet.
 *
 * React keeps the failure, so trying the page again can't help. Only a refresh can.
 */
export const isPageFileMissing = (error: unknown) =>
    /failed to fetch dynamically imported module|error loading dynamically imported module|importing a module script failed|not a valid javascript mime type|unable to preload css/i.test(
        String((error as Error | undefined)?.message ?? ''),
    );
