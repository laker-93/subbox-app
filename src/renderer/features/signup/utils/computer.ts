export type Computer = 'linux' | 'mac' | 'phone' | 'windows';

/**
 * What this browser is running on, to offer the right desktop app. `phone` covers tablets:
 * neither can run it. An iPad says it is a Mac, but no Mac has a touch screen.
 */
export const computerFrom = (userAgent: string, maxTouchPoints: number): Computer | null => {
    if (/Android|iPhone|iPad|iPod/i.test(userAgent)) return 'phone';
    if (/Macintosh/.test(userAgent)) return maxTouchPoints > 1 ? 'phone' : 'mac';
    if (/Windows/.test(userAgent)) return 'windows';
    if (/Linux/.test(userAgent) && !/CrOS/.test(userAgent)) return 'linux';
    return null;
};

export const thisComputer = (): Computer | null =>
    computerFrom(navigator.userAgent, navigator.maxTouchPoints);
