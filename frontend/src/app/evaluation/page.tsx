import type { Metadata } from 'next';
import EvaluationView from '@/components/evaluation/EvaluationView';

export const metadata: Metadata = { title: 'Your evaluation | UnderLay' };

export default function EvaluationPage() {
  return <EvaluationView />;
}
