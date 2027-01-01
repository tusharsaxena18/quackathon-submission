import type { Metadata } from 'next';
import HotSeatLive from '@/components/hotseat/HotSeatLive';

export const metadata: Metadata = { title: 'HotSeat, voice session | UnderLay' };

export default function HotSeatLivePage() {
  return <HotSeatLive />;
}
