/** The word drawn under the footer. The home page swaps in the startup name while someone types it. */
const DEFAULT_WORD = 'UnderLay';
let word = DEFAULT_WORD;
const listeners = new Set<() => void>();

export const getFooterWord = (): string => word;
export const getDefaultFooterWord = (): string => DEFAULT_WORD;

export function setFooterWord(next: string): void {
  word = next.trim() || DEFAULT_WORD;
  listeners.forEach((tell) => tell());
}

export function onFooterWord(tell: () => void): () => void {
  listeners.add(tell);
  return () => listeners.delete(tell);
}
