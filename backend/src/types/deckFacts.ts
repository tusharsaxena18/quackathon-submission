// Facts read from a pitch deck, for the founder to check before an evaluation starts.
import { z } from "zod";
import { FF_CATEGORIES } from "./financialForensics";
import { STAGES } from "./marketIntelligence";

/** Single facts. Founders and competitors are lists. */
export const DECK_FACT_FIELDS = [
    "startup_name", "website_url", "description", "category", "stage", "financial_category", "icp", "problem_statement",
    "geography", "country", "price_amount", "price_currency", "pricing_model",
] as const;
export type DeckFactField = (typeof DECK_FACT_FIELDS)[number];

const proof = { quote: z.string(), page: z.number() };

/** What the model returns. Nothing in it is trusted until its quote has been found in the deck. */
export const ExtractedFactsSchema = z.object({
    facts: z.array(z.object({ field: z.enum(DECK_FACT_FIELDS), value: z.string(), ...proof })),
    competitors: z.array(z.object({ name: z.string(), ...proof })),
    founders: z.array(z.object({ name: z.string(), role: z.string(), background: z.string(), linkedin_url: z.string(), ...proof })),
});
export type ExtractedFacts = z.infer<typeof ExtractedFactsSchema>;

export interface Proof {
    quote: string;
    page: number;
}

export interface DeckFacts {
    /** A fact the deck does not state is left out, never guessed. */
    facts: Partial<Record<DeckFactField, Proof & { value: string }>>;
    competitors: (Proof & { name: string })[];
    founders: (Proof & { name: string; role: string; background: string; linkedin_url: string | null })[];
    /** Why nothing could be read, in words a founder can act on. Null when the deck was read. */
    problem: string | null;
}

export const DECK_FACT_CHOICES: Partial<Record<DeckFactField, readonly string[]>> = { stage: STAGES, financial_category: FF_CATEGORIES };
