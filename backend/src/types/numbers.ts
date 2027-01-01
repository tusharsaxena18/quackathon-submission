// Shared number vocabulary for every agent that reads amounts out of documents or web text.

// lakh (1e5) and crore (1e7) are how Indian sources write counts and amounts ("6.3 crore MSMEs").
export const SCALES = ["thousand", "lakh", "million", "crore", "billion", "trillion", "none"] as const;
export type Scale = (typeof SCALES)[number];

/** A number as a document writes it, parsed by code (never by the LLM). */
export interface ParsedAmount {
    /** The digits as written, unsigned and unscaled: "(₹2.5 crore)" -> 2.5. Used to check the number is in its quote. */
    written: number;
    scale: Scale;
    /** Signed and scaled: "(₹2.5 crore)" -> -25,000,000. */
    value: number;
    percent: boolean;
    /** ISO code when the text shows one (symbol, code or "Rs"), else null. */
    currency: string | null;
}
