import { readApiKey } from "../../routes/requireApiKey";
import { readHotSeatOptions } from "./routes";
import { createHotSeatApp } from "./server";

const port = Number(process.env.HOT_SEAT_PORT ?? 8787);
const options = readHotSeatOptions();

try {
  // Local testing only, so other machines on the network cannot reach it.
  createHotSeatApp({ apiKey: readApiKey(), ...options }).listen(port, "127.0.0.1", () => {
    console.log(`Hot Seat test page: http://localhost:${port}`);
    console.log(`LLM ${options.useLlm ? "on" : "off"}, voice ${options.useTts ? "on" : "off"}, GitHub check ${options.liveCheck ? "on" : "off"}`);
    if (!process.env.PRODUCK_API_KEY) console.log("PRODUCK_API_KEY is not set: questions are not spoken and GitHub claims stay not verified.");
  });
} catch (err) {
  console.error("Hot Seat could not start:", err instanceof Error ? err.message : err);
  process.exit(1);
}
