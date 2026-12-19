'use client';

import { useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Database,
  Download,
  ExternalLink,
  FileCode,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { formatBytes, timeAgo } from '@/lib/format';

export interface FileItem {
  id: string;
  name: string;
  kind: string;
  mime: string;
  size: number;
  project_id: string | null;
  conversation_id: string | null;
  created_at: number;
  project_name?: string | null;
}

function visual(file: FileItem) {
  if (file.kind === 'image') return { label: 'Imagem', Icon: ImageIcon, color: '#79d8ff' };
  if (file.kind === 'code') return { label: 'Código', Icon: FileCode, color: '#5fe3cf' };
  if (file.kind === 'data') return { label: 'Script de dados', Icon: Database, color: '#ffbf69' };
  if (file.kind === 'document') return { label: 'Documento', Icon: FileText, color: '#9b8cff' };
  if (/\.(csv|tsv)$/i.test(file.name) || /csv/.test(file.mime)) return { label: 'Tabela', Icon: Database, color: '#67b7ff' };
  return { label: 'Texto', Icon: FileText, color: '#8b97a0' };
}

export function FileManager({ initialFiles }: { initialFiles: FileItem[] }) {
  const [files, setFiles] = useState<FileItem[]>(initialFiles);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  async function uploadFiles(list: FileList | File[] | null) {
    if (!list) return;
    const items = Array.from(list);
    if (items.length === 0) return;
    setUploading(true);
    setError('');
    setNotice('');
    let uploaded = 0;
    for (const file of items.slice(0, 8)) {
      const fd = new FormData();
      fd.append('file', file);
      try {
        const res = await fetch('/api/files', { method: 'POST', body: fd });
        const data = (await res.json()) as { file?: FileItem; error?: string };
        if (!res.ok || !data.file) {
          setError(`${file.name}: ${data.error ?? 'não foi possível enviar.'}`);
          continue;
        }
        uploaded += 1;
        setFiles((prev) => [{ ...(data.file as FileItem), project_id: null, conversation_id: null }, ...prev]);
      } catch {
        setError(`${file.name}: sem conexão com o servidor.`);
      }
    }
    if (uploaded > 0) setNotice(`${uploaded} arquivo(s) enviado(s). Já podem ser anexados nas conversas.`);
    setUploading(false);
    if (inputRef.current) inputRef.current.value = '';
  }

  async function deleteFile(file: FileItem) {
    if (busyId) return;
    if (!window.confirm(`Apagar o arquivo "${file.name}"? Essa ação é irreversível.`)) return;
    setBusyId(file.id);
    setError('');
    setNotice('');
    try {
      const res = await fetch(`/api/files/${file.id}`, { method: 'DELETE' });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error ?? 'Não foi possível apagar o arquivo.');
      } else {
        setFiles((prev) => prev.filter((f) => f.id !== file.id));
        setNotice('Arquivo apagado.');
      }
    } catch {
      setError('Sem conexão com o servidor. Tente novamente.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-5">
      {/* Upload */}
      <section
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          void uploadFiles(e.dataTransfer.files);
        }}
        className={`rounded-[22px] border border-dashed p-6 text-center transition-colors sm:p-8 ${dragOver ? 'border-signal/60 bg-signal/[0.06]' : 'border-line bg-white/[0.018]'}`}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          accept="image/png,image/jpeg,image/webp,image/gif,.csv,.tsv,.txt,.md,.json,.js,.mjs,.ts,.tsx,.jsx,.py,.html,.css,.xml,.yml,.yaml,.sql,.sh"
          className="hidden"
          onChange={(e) => void uploadFiles(e.target.files)}
        />
        <span className={`mx-auto flex h-11 w-11 items-center justify-center rounded-2xl border ${dragOver ? 'border-signal/40 bg-signal/10 text-signal' : 'border-line bg-white/[0.03] text-muted'}`}>
          {uploading ? <Loader2 size={20} className="spin" /> : <Upload size={20} />}
        </span>
        <p className="mt-3.5 text-[14px] font-medium text-white">{uploading ? 'Enviando arquivos...' : 'Arraste arquivos aqui'}</p>
        <p className="mx-auto mt-1 max-w-lg text-[12.5px] leading-relaxed text-muted">
          ou{' '}
          <button type="button" onClick={() => inputRef.current?.click()} disabled={uploading} className="font-medium text-signal underline underline-offset-4 hover:text-white disabled:opacity-50">
            escolha do dispositivo
          </button>
          . Imagens (PNG, JPEG, WebP, GIF), CSV, JSON, TXT, MD e código em texto, até 4 MB cada.
        </p>
      </section>

      {notice && (
        <div className="flex items-start justify-between gap-3 rounded-2xl border border-signal/25 bg-signal/[0.06] px-4 py-3 text-[12.5px] leading-relaxed text-[#dff5b5]" role="status">
          <span className="flex items-start gap-2"><Check size={14} className="mt-0.5 shrink-0 text-signal" />{notice}</span>
          <button type="button" onClick={() => setNotice('')} aria-label="Fechar aviso" className="rounded p-0.5 hover:bg-white/[0.06]"><X size={13} /></button>
        </div>
      )}
      {error && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-rose/25 bg-rose/[0.08] px-4 py-3 text-[12.5px] leading-relaxed text-[#ffb3bc]" role="alert">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          <span className="flex-1">{error}</span>
          <button type="button" onClick={() => setError('')} aria-label="Fechar erro" className="rounded p-0.5 hover:bg-white/[0.06]"><X size={13} /></button>
        </div>
      )}

      {/* Lista */}
      <section>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-[15px] font-medium text-white">Arquivos</h2>
          <span className="text-[12px] text-faint">{files.length} {files.length === 1 ? 'item' : 'itens'}</span>
        </div>

        {files.length === 0 ? (
          <div className="panel flex flex-col items-center px-6 py-14 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-line bg-white/[0.03] text-signal"><FolderOpen size={22} /></span>
            <h3 className="mt-4 text-[16px] font-medium text-white">Nenhum arquivo ainda</h3>
            <p className="mt-2 max-w-md text-[13px] leading-relaxed text-muted">Envie um CSV para analisar no Tear, uma imagem para a Mirada ou qualquer texto que queira usar como contexto. Os artefatos gerados pelos Fios também aparecem aqui.</p>
          </div>
        ) : (
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {files.map((file) => {
              const { label, Icon: FileIcon, color } = visual(file);
              const isImage = file.kind === 'image';
              const busy = busyId === file.id;
              return (
                <li key={file.id} className="panel-flat flex flex-col overflow-hidden">
                  {isImage ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={`/api/files/${file.id}`} alt={file.name} className="h-36 w-full border-b border-line object-cover" />
                  ) : (
                    <div className="flex h-20 items-center justify-center border-b border-line bg-[#070a0e]/70">
                      <span className="flex h-10 w-10 items-center justify-center rounded-2xl border border-line" style={{ color, background: `${color}10` }}>
                        <FileIcon size={19} />
                      </span>
                    </div>
                  )}
                  <div className="flex flex-1 flex-col p-4">
                    <div className="flex items-start justify-between gap-2">
                      <p className="min-w-0 flex-1 truncate font-mono text-[12px] text-ink" title={file.name}>{file.name}</p>
                      <span className="chip shrink-0 !py-0.5 text-[10px]" style={{ color, borderColor: `${color}33` }}>{label}</span>
                    </div>
                    <p className="mt-1.5 text-[11px] text-faint">
                      {formatBytes(file.size)} · {timeAgo(file.created_at)}
                    </p>
                    {file.project_name && (
                      <p className="mt-1 truncate text-[11px] text-teal">Gerado no Fio: {file.project_name}</p>
                    )}
                    <div className="mt-auto flex items-center gap-1.5 pt-3.5">
                      <a href={`/api/files/${file.id}`} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm !px-2.5 !py-1.5 !text-[12px]" title="Abrir em nova aba">
                        <ExternalLink size={13} /> Abrir
                      </a>
                      <a href={`/api/files/${file.id}?download=1`} className="btn btn-ghost btn-sm !px-2.5 !py-1.5 !text-[12px]" title="Baixar arquivo">
                        <Download size={13} /> Baixar
                      </a>
                      <button
                        type="button"
                        onClick={() => deleteFile(file)}
                        disabled={busy}
                        className="ml-auto rounded-lg p-2 text-faint transition-colors hover:bg-rose/10 hover:text-rose disabled:opacity-40"
                        aria-label={`Apagar ${file.name}`}
                        title="Apagar"
                      >
                        {busy ? <Loader2 size={14} className="spin" /> : <Trash2 size={14} />}
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <p className="rounded-2xl border border-line bg-white/[0.02] p-4 text-[12.5px] leading-relaxed text-faint">
        Por segurança, arquivos de texto, código e HTML são exibidos como texto puro ao abrir. Para usar um HTML gerado, baixe o arquivo e abra localmente. Imagens ficam disponíveis para anexar no chat e, com um provedor de visão configurado, são interpretadas pela Mirada.
      </p>
    </div>
  );
}
