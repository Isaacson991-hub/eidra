import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ThreadDetail } from '@/components/ThreadDetail';
import { requireUser } from '@/lib/auth';
import { getProjectBundle } from '@/lib/projects';

export const metadata: Metadata = { title: 'Fio de Intenção' };
export const dynamic = 'force-dynamic';

export default async function ThreadPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const project = getProjectBundle(user.id, id);
  if (!project) notFound();

  return <ThreadDetail initialProject={project} />;
}
