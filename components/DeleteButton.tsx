'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Loader2, Trash2 } from 'lucide-react';

export function DeleteButton({
  endpoint,
  confirmText,
  redirectTo,
  label,
  iconOnly = false,
  className = '',
}: {
  endpoint: string;
  confirmText: string;
  redirectTo?: string;
  label?: string;
  iconOnly?: boolean;
  className?: string;
}) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);

  async function handleDelete(event: React.MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    if (loading) return;
    if (!window.confirm(confirmText)) return;
    setLoading(true);
    try {
      const res = await fetch(endpoint, { method: 'DELETE' });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        window.alert(data.error ?? 'Não foi possível apagar agora.');
        setLoading(false);
        return;
      }
      if (redirectTo) router.push(redirectTo);
      router.refresh();
    } catch {
      window.alert('Sem conexão com o servidor. Tente novamente.');
    } finally {
      setLoading(false);
    }
  }

  if (iconOnly) {
    return (
      <button
        type="button"
        onClick={handleDelete}
        disabled={loading}
        className={`rounded-lg p-2 text-faint transition-colors hover:bg-rose/10 hover:text-rose disabled:opacity-50 ${className}`}
        aria-label={label ?? 'Apagar'}
        title={label ?? 'Apagar'}
      >
        {loading ? <Loader2 size={15} className="spin" /> : <Trash2 size={15} />}
      </button>
    );
  }

  return (
    <button type="button" onClick={handleDelete} disabled={loading} className={`btn btn-danger btn-sm ${className}`}>
      {loading ? <Loader2 size={14} className="spin" /> : <Trash2 size={14} />}
      {label ?? 'Apagar'}
    </button>
  );
}
