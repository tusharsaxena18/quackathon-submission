import type { Metadata } from 'next';
import DeckCheck from '@/components/evaluation/DeckCheck';

export const metadata: Metadata = { title: 'Check what we found | UnderLay' };

export default function CheckPage() {
  return <DeckCheck />;
}
