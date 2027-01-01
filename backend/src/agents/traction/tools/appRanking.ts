import googlePlayScraper from "google-play-scraper";
import type { AppRanking } from "../../../types/traction";

const TIMEOUT_MS = 20000;
/** The most one search can ask for. Google often returns far fewer. */
const MAX_RESULTS = 250;

export interface AppRankingInput {
    /** Google Play app ID of the startup's own app, e.g. "com.acme.app". */
    playPackage: string;
    keyword: string;
    country: string;
}

export type AppSearch = (options: { term: string; country: string; num: number }) => Promise<{ appId: string }[]>;

/**
 * Position of the startup's own app in a Google Play search for the keyword. The app is matched by ID, because titles
 * are not unique. A null rank means it was not among the results Google returned. Throws when the search itself fails,
 * so that a failure is never mistaken for "not ranked".
 */
export async function checkAppRanking(
    input: AppRankingInput,
    search: AppSearch = googlePlayScraper.search,
    now = Date.now,
): Promise<AppRanking> {
    const { playPackage, keyword, country } = input;
    let timer: NodeJS.Timeout | undefined;
    // The scraper takes no abort signal, so a slow search can only be abandoned, not cancelled.
    const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`Google Play search timed out after ${TIMEOUT_MS / 1000}s`)), TIMEOUT_MS);
    });

    try {
        const results = await Promise.race([search({ term: keyword, country, num: MAX_RESULTS }), timeout]);
        const index = results.findIndex((app) => app.appId === playPackage);
        return {
            rank: index === -1 ? null : index + 1,
            resultsChecked: results.length,
            playPackage,
            keyword,
            country,
            checkedAt: new Date(now()).toISOString().split(".")[0] + "Z",
            trust: "measured",
        };
    } finally {
        clearTimeout(timer);
    }
}
