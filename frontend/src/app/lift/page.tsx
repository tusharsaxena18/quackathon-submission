import type { Metadata } from 'next';
import LiftView from '@/components/LiftView';

export const metadata: Metadata = {
  title: 'UnderLay, lift the corner',
};

export default function LiftPage() {
  return <LiftView />;
}
