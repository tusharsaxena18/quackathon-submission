import type { AdapterMap } from "./adapter";
import { aiVisibilityAdapter } from "./aiVisibility";
import { aiVisibilityAdvisorAdapter } from "./aiVisibilityAdvisor";
import { businessModelAdapter } from "./businessModel";
import { financialForensicsAdapter } from "./financialForensics";
import { founderDnaAdapter } from "./founderDna";
import { marketIntelligenceAdapter } from "./marketIntelligence";
import { tractionAdapter } from "./traction";

export const ADAPTERS: AdapterMap = {
    business_model: businessModelAdapter,
    traction: tractionAdapter,
    market_intelligence: marketIntelligenceAdapter,
    founder_dna: founderDnaAdapter,
    financial_forensics: financialForensicsAdapter,
    ai_visibility: aiVisibilityAdapter,
    ai_visibility_advisor: aiVisibilityAdvisorAdapter,
};
