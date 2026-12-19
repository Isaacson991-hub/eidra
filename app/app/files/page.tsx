import type { Metadata } from 'next';
import { FileManager, type FileItem } from '@/components/FileManager';
import { requireUser } from '@/lib/auth';
import { getDb } from '@/lib/db';

export const metadata: Metadata = { title: 'Arquivos' };
export const dynamic = 'force-dynamic';

export default async function FilesPage() {
  const user = await requireUser();
  const files = getDb()
    .prepare(
      `SELECT a.id, a.name, a.kind, a.mime, a.size, a.project_id, a.conversation_id, a.created_at, p.name AS project_name
       FROM artifacts a LEFT JOIN projects p ON p.id = a.project_id
       WHERE a.user_id = ? ORDER BY a.created_at DESC LIMIT 200`,
    )
    .all(user.id) as FileItem[];

  return (
    <div className="page-wrap">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Arquivos</p>
          <h1 className="mt-2 text-[30px] font-medium leading-tight tracking-[-0.035em] text-white sm:text-[36px]">Tudo o que entra. Tudo o que nasce aqui.</h1>
          <p className="mt-1.5 max-w-2xl text-[14px] leading-relaxed text-muted">
            Envie arquivos para usar como contexto no chat e encontre os artefatos gerados pelos Fios de Intenção — protótipos, API, scripts e documentos.
          </p>
        </div>
      </div>
      <div className="mt-7">
        <FileManager initialFiles={files} />
      </div>
    </div>
  );
}
