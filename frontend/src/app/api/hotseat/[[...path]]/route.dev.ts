// Development only: next.config.ts leaves .dev.ts files out of the published site, where worker/index.ts does this job.
import { devHandler } from '@/server/devTarget';
import { proxyHotSeat } from '@/server/hotSeatProxy';

export const GET = devHandler(proxyHotSeat);
export const POST = GET;
