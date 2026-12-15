/*
 * The plain words of the Roster screen (P26-18), kept apart from the component so a test can read them. Nothing here touches the network.
 */

export const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;
