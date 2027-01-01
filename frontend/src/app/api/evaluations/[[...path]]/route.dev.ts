// Development only: next.config.ts leaves .dev.ts files out of the published site, where worker/index.ts does this job.
import { devHandler } from '@/server/devTarget';
import { proxyEvaluation } from '@/server/evaluationProxy';

export const GET = devHandler(proxyEvaluation);
export const POST = GET;
