import type { Metadata } from 'next';
import LiftView from '@/components/LiftView';

export const metadata: Metadata = {
  title: 'UnderLay, marking up its own page',
};

export default function MarkedPage() {
  return <LiftView marked />;
}
