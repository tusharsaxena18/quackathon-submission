// Usage: npm run forensics:run -- input.json
import fs from "fs/promises";
import { runFinancialForensicsAgent } from "./financialForensicsAgent";

async function main(): Promise<void> {
    const file = process.argv[2];
    if (!file) {
        console.error("Usage: npm run forensics:run -- <input.json>");
        process.exitCode = 1;
        return;
    }
    const input: unknown = JSON.parse(await fs.readFile(file, "utf-8"));
    const output = await runFinancialForensicsAgent(input);
    console.log(JSON.stringify(output, null, 2));
    if (output.status === "failed") process.exitCode = 1;
}

main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
});
