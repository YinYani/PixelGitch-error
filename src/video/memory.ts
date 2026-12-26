/** How much memory the caches of the studio may take: less on a small device. */

const MB = 1024 * 1024;
/** GB, as the browser tells it: 8 at most. Those that keep silent are often phones. */
export const deviceMemory = (navigator as { deviceMemory?: number }).deviceMemory ?? 4;
const share = deviceMemory >= 8 ? 1 : deviceMemory >= 4 ? 0.5 : 0.25;

/** Bytes for a cache that takes `most` megabytes on a big computer. */
export const budget = (most: number) => Math.round(most * share) * MB;
