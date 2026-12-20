'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUp,
  Brain,
  Check,
  ChevronDown,
  Copy,
  Cpu,
  FileText,
  History,
  Image as ImageIcon,
  Loader2,
  Mic,
  Paperclip,
  Plus,
  ShieldCheck,
  Square,
  ThumbsDown,
  ThumbsUp,
  Volume2,
  X,
} from 'lucide-react';
import { BrandMark } from '@/components/Brand';
import { Icon } from '@/components/Icon';
import { Markdown } from '@/components/Markdown';
import { MODULES, getAgent, getModule, type ModuleId } from '@/lib/catalog';
import type { TraceStep } from '@/lib/engine/local';
import { timeAgo } from '@/lib/format';

export interface ChatAttachment {
  id: string;
  name: string;
  kind: string;
  mime?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  module?: string | null;
  profile?: string | null;
  model?: string | null;
  trace?: TraceStep[] | null;
  attachments?: ChatAttachment[] | null;
  tokens_in?: number;
  tokens_out?: number;
  feedback?: 'up' | 'down' | null;
  correction?: string | null;
  created_at?: number;
  pending?: boolean;
  error?: boolean;
  status?: string;
}

export interface ConversationSummary {
  id: string;
  title: string;
  module: string;
  updated_at: number;
}

const PROFILE_NAMES: Record<string, string> = {
  'eidra-local': 'EIDRA Local',
  local: 'EIDRA Local',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  groq: 'Groq',
  gemini: 'Gemini',
  openrouter: 'OpenRouter',
  auto: 'Automático',
};

function engineName(profile?: string | null): string {
  if (!profile) return 'EIDRA';
  return PROFILE_NAMES[profile] ?? profile;
}

function stripForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' Bloco de código omitido. ')
    .replace(/\[(.*?)\]\(.*?\)/g, '$1')
    .replace(/[#*_>`|~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1400);
}

function currentTime(ts?: number): string {
  if (!ts) return '';
  return new Date(ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

export function ChatView({
  conversationId: initialConversationId,
  initialTitle,
  initialMessages,
  initialModule,
  initialConversations,
  engineLabel,
  firstName,
}: {
  conversationId?: string | null;
  initialTitle?: string;
  initialMessages?: ChatMessage[];
  initialModule?: ModuleId;
  initialConversations: ConversationSummary[];
  engineLabel: string;
  firstName: string;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>(initialMessages ?? []);
  const [conversationId, setConversationId] = useState<string | null>(initialConversationId ?? null);
  const [conversationTitle, setConversationTitle] = useState(initialTitle ?? 'Nova conversa');
  const [conversations, setConversations] = useState<ConversationSummary[]>(initialConversations);
  const [module, setModule] = useState<ModuleId>(initialModule ?? 'core');
  const [moduleOpen, setModuleOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [correctingId, setCorrectingId] = useState<string | null>(null);
  const [correctionText, setCorrectionText] = useState('');
  const [saveCorrection, setSaveCorrection] = useState(true);
  const [feedbackBusy, setFeedbackBusy] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const recognitionRef = useRef<{ stop: () => void } | null>(null);

  const mod = getModule(module);
  const showEmpty = messages.length === 0;

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, sending]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      recognitionRef.current?.stop();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel();
    };
  }, []);

  // Fecha o menu de módulos ao clicar fora
  useEffect(() => {
    if (!moduleOpen) return;
    const close = () => setModuleOpen(false);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [moduleOpen]);

  function autoGrow() {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 168)}px`;
  }

  function pickModule(next: ModuleId) {
    setModule(next);
    setModuleOpen(false);
    textareaRef.current?.focus();
  }

  function useSuggestion(text: string) {
    setInput(text);
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
      autoGrow();
    });
  }

  async function handleFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    const room = 4 - attachments.length;
    if (room <= 0) {
      setError('Você já anexou 4 arquivos nesta mensagem. Remova um para adicionar outro.');
      return;
    }
    const files = Array.from(fileList).slice(0, room);
    setUploading(true);
    setError('');
    for (const file of files) {
      const fd = new FormData();
      fd.append('file', file);
      try {
        const res = await fetch('/api/files', { method: 'POST', body: fd });
        const data = (await res.json()) as { file?: ChatAttachment; error?: string };
        if (!res.ok || !data.file) {
          setError(data.error ?? `Não foi possível enviar ${file.name}.`);
          continue;
        }
        setAttachments((prev) => (prev.length >= 4 ? prev : [...prev, data.file as ChatAttachment]));
      } catch {
        setError(`Sem conexão para enviar ${file.name}. Tente novamente.`);
      }
    }
    setUploading(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  function speak(text: string, id: string) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setError('Seu navegador não oferece leitura em voz alta.');
      return;
    }
    if (speakingId === id) {
      window.speechSynthesis.cancel();
      setSpeakingId(null);
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(stripForSpeech(text));
    utterance.lang = 'pt-BR';
    utterance.onend = () => setSpeakingId(null);
    utterance.onerror = () => setSpeakingId(null);
    setSpeakingId(id);
    window.speechSynthesis.speak(utterance);
  }

  function autoSpeak(text: string, id: string) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(stripForSpeech(text));
    utterance.lang = 'pt-BR';
    utterance.onend = () => setSpeakingId((current) => (current === id ? null : current));
    utterance.onerror = () => setSpeakingId((current) => (current === id ? null : current));
    setSpeakingId(id);
    window.speechSynthesis.speak(utterance);
  }

  function toggleVoiceInput() {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    type RecognitionLike = {
      lang: string;
      interimResults: boolean;
      continuous: boolean;
      onresult: ((event: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null;
      onerror: ((event: { error?: string }) => void) | null;
      onend: (() => void) | null;
      start: () => void;
      stop: () => void;
    };
    const w = window as unknown as { SpeechRecognition?: new () => RecognitionLike; webkitSpeechRecognition?: new () => RecognitionLike };
    const Recognition = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Recognition) {
      setError('Este navegador não oferece ditado por voz. Você pode digitar ou usar o botão de ouvir nas respostas.');
      return;
    }
    try {
      const recognition = new Recognition();
      recognition.lang = 'pt-BR';
      recognition.interimResults = false;
      recognition.continuous = false;
      recognition.onresult = (event) => {
        const transcript = Array.from({ length: event.results.length }, (_, i) => event.results[i][0].transcript).join(' ').trim();
        if (transcript) {
          setInput((prev) => `${prev}${prev ? ' ' : ''}${transcript}`);
          requestAnimationFrame(() => {
            textareaRef.current?.focus();
            autoGrow();
          });
        }
      };
      recognition.onerror = (event) => {
        if (event.error !== 'aborted') setError('Não consegui ouvir o microfone. Verifique a permissão do navegador.');
        setListening(false);
      };
      recognition.onend = () => setListening(false);
      recognitionRef.current = recognition;
      recognition.start();
      setListening(true);
      setError('');
    } catch {
      setError('Não foi possível iniciar o microfone neste dispositivo.');
      setListening(false);
    }
  }

  async function sendMessage() {
    const text = input.trim();
    if (!text || sending || uploading) return;
    if (text.length > 12_000) {
      setError('Mensagem muito longa. O limite é 12.000 caracteres.');
      return;
    }
    setError('');
    setNotice('');

    const sentAttachments = attachments;
    const userTempId = `u-${Date.now()}`;
    const assistantTempId = `a-${Date.now()}`;
    const requestConversationId = conversationId;
    const isNew = !requestConversationId;
    const requestModule = module;

    setMessages((prev) => [
      ...prev,
      { id: userTempId, role: 'user', content: text, attachments: sentAttachments.length ? sentAttachments : null },
      { id: assistantTempId, role: 'assistant', content: '', pending: true, module: requestModule, status: 'Preparando resposta...' },
    ]);
    setInput('');
    setAttachments([]);
    if (textareaRef.current) textareaRef.current.style.height = 'auto';
    setSending(true);

    const controller = new AbortController();
    abortRef.current = controller;
    let receivedAny = false;
    let serverError = false;

    const applyEvent = (ev: Record<string, unknown>) => {
      const type = ev.type as string;
      if (type === 'status') {
        const label = String(ev.label ?? 'Processando...');
        setMessages((prev) => prev.map((m) => (m.id === assistantTempId ? { ...m, status: label } : m)));
      } else if (type === 'delta') {
        const delta = String(ev.text ?? '');
        if (!delta) return;
        receivedAny = true;
        setMessages((prev) => prev.map((m) => (m.id === assistantTempId ? { ...m, content: m.content + delta, status: '' } : m)));
      } else if (type === 'done') {
        const newId = String(ev.messageId ?? assistantTempId);
        const newConversationId = String(ev.conversationId ?? '');
        const trace = (ev.trace as TraceStep[]) ?? [];
        const usage = (ev.usage as { inputTokens?: number; outputTokens?: number }) ?? {};
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantTempId
              ? {
                  ...m,
                  id: newId,
                  pending: false,
                  status: '',
                  role: 'assistant',
                  module: String(ev.module ?? requestModule),
                  profile: String(ev.profile ?? 'eidra-local'),
                  model: String(ev.model ?? ''),
                  trace,
                  tokens_in: usage.inputTokens ?? 0,
                  tokens_out: usage.outputTokens ?? 0,
                  created_at: Date.now(),
                }
              : m,
          ),
        );
        if (newConversationId) {
          setConversationId(newConversationId);
          const title = String(ev.conversationTitle ?? conversationTitle);
          if (isNew) {
            setConversationTitle(title);
            window.history.replaceState(null, '', `/app/chat/${newConversationId}`);
          }
          setConversations((prev) => {
            const others = prev.filter((c) => c.id !== newConversationId);
            return [{ id: newConversationId, title, module: String(ev.module ?? requestModule), updated_at: Date.now() }, ...others];
          });
        }
        if (ev.memorySaved) setNotice('Memória de longo prazo atualizada. Você pode ver ou apagar o item em Memória.');
        else if (ev.fallback) setNotice('O provedor externo não estava disponível ou o limite de tokens foi atingido. A resposta veio do motor EIDRA Local.');
        const finalContent = (ev.content as string | undefined) ?? '';
        if (requestModule === 'voice') {
          const textToSpeak = finalContent || '';
          if (textToSpeak) autoSpeak(textToSpeak, newId);
        }
        setSending(false);
      } else if (type === 'error') {
        serverError = true;
        const message = String(ev.message ?? 'Não foi possível concluir a resposta agora.');
        setMessages((prev) => prev.map((m) => (m.id === assistantTempId ? { ...m, pending: false, error: true, status: '', content: message } : m)));
        setSending(false);
      }
    };

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          conversationId: requestConversationId,
          module: requestModule,
          content: text,
          attachmentIds: sentAttachments.map((a) => a.id),
        }),
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error ?? 'Não foi possível enviar a mensagem agora.');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let doneReceived = false;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let newline = buffer.indexOf('\n');
        while (newline >= 0) {
          const line = buffer.slice(0, newline).trim();
          buffer = buffer.slice(newline + 1);
          newline = buffer.indexOf('\n');
          if (!line) continue;
          let ev: Record<string, unknown>;
          try {
            ev = JSON.parse(line) as Record<string, unknown>;
          } catch {
            continue;
          }
          if (ev.type === 'done') doneReceived = true;
          applyEvent(ev);
        }
      }
      if (buffer.trim()) {
        try {
          const ev = JSON.parse(buffer.trim()) as Record<string, unknown>;
          if (ev.type === 'done') doneReceived = true;
          applyEvent(ev);
        } catch {
          // fragmento incompleto, ignora
        }
      }
      if (!doneReceived && !serverError) {
        throw new Error('A conexão terminou antes do fim da resposta. Tente novamente.');
      }
      setSending(false);
    } catch (err) {
      const aborted = err instanceof DOMException && err.name === 'AbortError';
      if (aborted) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantTempId
              ? {
                  ...m,
                  pending: false,
                  status: '',
                  content: m.content ? `${m.content}\n\n_Resposta interrompida por você._` : '_Resposta interrompida por você._',
                  trace: [],
                }
              : m,
          ),
        );
      } else {
        const message = err instanceof Error ? err.message : 'Não foi possível concluir a resposta agora.';
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantTempId
              ? {
                  ...m,
                  pending: false,
                  error: !receivedAny,
                  status: '',
                  content: receivedAny ? `${m.content}\n\n_${message}_` : message,
                  trace: [],
                }
              : m,
          ),
        );
      }
      setSending(false);
    } finally {
      abortRef.current = null;
    }
  }

  function stopSending() {
    abortRef.current?.abort();
  }

  async function sendUpFeedback(id: string) {
    if (feedbackBusy) return;
    setFeedbackBusy(id);
    setError('');
    try {
      const res = await fetch(`/api/messages/${id}/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rating: 'up' }),
      });
      if (res.ok) {
        setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, feedback: 'up', correction: null } : m)));
        setCorrectingId(null);
      } else {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error ?? 'Não foi possível registrar seu feedback.');
      }
    } catch {
      setError('Sem conexão para registrar o feedback.');
    } finally {
      setFeedbackBusy(null);
    }
  }

  async function submitCorrection(id: string) {
    if (feedbackBusy) return;
    const correction = correctionText.trim();
    if (correction.length < 3) {
      setError('Descreva o que a EIDRA deveria ter feito de diferente (mínimo 3 caracteres).');
      return;
    }
    setFeedbackBusy(id);
    setError('');
    try {
      const res = await fetch(`/api/messages/${id}/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rating: 'down', correction, saveAsMemory: saveCorrection }),
      });
      const data = (await res.json()) as { error?: string; memorySaved?: boolean };
      if (!res.ok) {
        setError(data.error ?? 'Não foi possível registrar a correção.');
      } else {
        setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, feedback: 'down', correction } : m)));
        setCorrectingId(null);
        setCorrectionText('');
        setNotice(data.memorySaved ? 'Correção registrada e guardada na memória. Vou considerá-la nas próximas respostas relevantes.' : 'Correção registrada. Obrigada por me mostrar o caminho.');
      }
    } catch {
      setError('Sem conexão para registrar a correção.');
    } finally {
      setFeedbackBusy(null);
    }
  }

  async function copyMessage(id: string, content: string) {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedId(id);
      setTimeout(() => setCopiedId((current) => (current === id ? null : current)), 1600);
    } catch {
      setError('Não foi possível copiar automaticamente neste navegador.');
    }
  }

  const historyList = useMemo(
    () => [...conversations].sort((a, b) => b.updated_at - a.updated_at),
    [conversations],
  );

  return (
    <div className="flex h-[calc(100dvh-120px)] -mb-24 flex-col overflow-hidden lg:mb-0 lg:h-screen">
      {/* Cabeçalho do chat */}
      <header className="relative z-20 flex h-[58px] shrink-0 items-center gap-2 border-b border-line bg-bg/85 px-3 backdrop-blur-xl sm:px-5">
        <Link
          href="/app/conversations"
          className="rounded-xl p-2 text-muted transition-colors hover:bg-white/[0.05] hover:text-ink"
          aria-label="Voltar para conversas"
          title="Conversas"
        >
          <ArrowLeft size={17} />
        </Link>
        <button
          type="button"
          onClick={() => setHistoryOpen(true)}
          className="rounded-xl p-2 text-muted transition-colors hover:bg-white/[0.05] hover:text-ink xl:hidden"
          aria-label="Abrir histórico de conversas"
          title="Histórico de conversas"
        >
          <History size={17} />
        </button>

        <div className="min-w-0 flex-1">
          <p className="truncate text-[13.5px] font-medium text-ink">{conversationId ? conversationTitle : 'Nova conversa'}</p>
          <p className="flex items-center gap-1.5 truncate text-[11px] text-faint">
            <span className="inline-flex items-center gap-1"><Cpu size={10} /> {engineLabel}</span>
            <span>·</span>
            <span>{mod.name}</span>
          </p>
        </div>

        {/* Seletor de módulo */}
        <div className="relative" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            onClick={() => setModuleOpen((v) => !v)}
            className="flex items-center gap-2 rounded-xl border border-line bg-white/[0.035] px-2.5 py-2 text-[12.5px] text-ink transition-colors hover:border-line2 sm:px-3"
            aria-haspopup="listbox"
            aria-expanded={moduleOpen}
          >
            <span style={{ color: mod.accent }}><Icon name={mod.icon} size={15} /></span>
            <span className="max-w-[86px] truncate sm:max-w-none">{mod.name}</span>
            <ChevronDown size={13} className={`text-faint transition-transform ${moduleOpen ? 'rotate-180' : ''}`} />
          </button>
          {moduleOpen && (
            <div className="absolute right-0 top-[calc(100%+8px)] z-40 max-h-[70vh] w-[300px] max-w-[calc(100vw-24px)] overflow-y-auto rounded-2xl border border-line bg-panel p-2 shadow-2xl animate-fade-up" role="listbox" aria-label="Escolher módulo">
              <p className="px-2.5 pb-1.5 pt-1 text-[10.5px] uppercase tracking-[0.15em] text-faint">Módulos</p>
              {MODULES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  role="option"
                  aria-selected={m.id === module}
                  onClick={() => pickModule(m.id)}
                  className={`flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2.5 text-left transition-colors ${m.id === module ? 'bg-white/[0.07]' : 'hover:bg-white/[0.04]'}`}
                >
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line" style={{ color: m.accent, background: `${m.accent}10` }}>
                    <Icon name={m.icon} size={14} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-medium text-ink">{m.name}</span>
                      <span className="text-[10.5px] text-faint">{m.role}</span>
                    </span>
                    <span className="mt-0.5 block text-[11.5px] leading-snug text-faint">{m.description}</span>
                  </span>
                  {m.id === module && <Check size={14} className="mt-1 shrink-0 text-signal" />}
                </button>
              ))}
            </div>
          )}
        </div>

        <a href="/app/chat" className="hidden rounded-xl border border-line bg-white/[0.035] p-2 text-muted transition-colors hover:border-line2 hover:text-ink sm:inline-flex" aria-label="Nova conversa" title="Nova conversa">
          <Plus size={16} />
        </a>
      </header>

      {sending && <div className="shimmer h-[2px] w-full shrink-0" aria-hidden="true" />}
      {notice && (
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-line bg-signal/[0.055] px-4 py-2.5 text-[12px] leading-relaxed text-[#dff5b5] sm:px-6" role="status">
          <span className="flex items-start gap-2"><ShieldCheck size={14} className="mt-0.5 shrink-0 text-signal" />{notice}</span>
          <button type="button" onClick={() => setNotice('')} className="shrink-0 rounded-md p-1 text-signal/70 hover:bg-white/[0.06] hover:text-signal" aria-label="Fechar aviso"><X size={13} /></button>
        </div>
      )}

      {/* Mensagens */}
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col px-4 py-5 sm:px-6 sm:py-7">
          {showEmpty ? (
            <div className="flex flex-1 flex-col justify-center py-6">
              <div className="animate-fade-up">
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-line" style={{ background: `${mod.accent}12`, color: mod.accent }}>
                  <Icon name={mod.icon} size={21} />
                </div>
                <p className="mt-5 text-[11px] font-medium uppercase tracking-[0.16em]" style={{ color: mod.accent }}>{mod.name} · {mod.role}</p>
                <h1 className="mt-2 max-w-xl text-[27px] font-medium leading-[1.14] tracking-[-0.035em] text-white sm:text-[33px]">
                  Olá, {firstName}. O que vamos colocar em movimento?
                </h1>
                <p className="mt-3 max-w-lg text-[14px] leading-relaxed text-muted">{mod.description}</p>

                <div className="mt-6 grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {mod.suggestions.map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      onClick={() => useSuggestion(suggestion)}
                      className="rounded-2xl border border-line bg-white/[0.025] px-3.5 py-3 text-left text-[12.5px] leading-snug text-muted transition-colors hover:border-line2 hover:bg-white/[0.045] hover:text-ink"
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>

                <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 text-[11.5px] text-faint">
                  <span className="inline-flex items-center gap-1.5"><Paperclip size={12} /> Anexe CSV, texto, código ou imagem</span>
                  <span className="inline-flex items-center gap-1.5"><Brain size={12} /> <code className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10.5px] text-muted">/lembrar</code> guarda uma preferência</span>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-6">
              {messages.map((message) =>
                message.role === 'user' ? (
                  <div key={message.id} className="flex justify-end animate-fade-up">
                    <div className="max-w-[88%] sm:max-w-[78%]">
                      <div className="rounded-2xl rounded-br-md border border-line bg-white/[0.055] px-4 py-3">
                        {message.attachments && message.attachments.length > 0 && (
                          <div className="mb-2.5 flex flex-wrap gap-1.5">
                            {message.attachments.map((att) => (
                              <span key={att.id} className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-line bg-black/25 px-2 py-1 text-[11px] text-muted">
                                {att.kind === 'image' ? <ImageIcon size={11} className="shrink-0 text-teal" /> : <FileText size={11} className="shrink-0 text-teal" />}
                                <span className="truncate">{att.name}</span>
                              </span>
                            ))}
                          </div>
                        )}
                        <p className="whitespace-pre-wrap break-words text-[14.5px] leading-relaxed text-ink">{message.content}</p>
                      </div>
                      {message.created_at && <p className="mt-1.5 pr-1 text-right text-[10.5px] text-faint">{currentTime(message.created_at)}</p>}
                    </div>
                  </div>
                ) : (
                  <div key={message.id} className="animate-fade-up">
                    {/* Cabeçalho da resposta */}
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      <span className="flex h-6 w-6 items-center justify-center rounded-lg border border-line bg-white/[0.03]">
                        <BrandMark size={15} />
                      </span>
                      <span className="text-[12.5px] font-medium text-ink">EIDRA</span>
                      {message.pending && (
                        <span className="chip !py-0.5 border-signal/25 text-signal"><span className="h-1.5 w-1.5 rounded-full bg-signal animate-pulse-soft" /> {message.status || 'processando'}</span>
                      )}
                      {!message.pending && !message.error && message.profile && (
                        <span className="chip !py-0.5"><Cpu size={10} /> {engineName(message.profile)}</span>
                      )}
                      {!message.pending && !message.error && message.module && (
                        <span className="hidden text-[11px] text-faint sm:inline">· {getModule(message.module).name}</span>
                      )}
                    </div>

                    {/* Conteúdo */}
                    {message.pending && !message.content ? (
                      <div className="rounded-2xl border border-line bg-white/[0.02] px-4 py-4">
                        <div className="flex items-center gap-2.5 text-[13px] text-muted">
                          <span className="flex gap-1">
                            <span className="h-1.5 w-1.5 rounded-full bg-signal animate-blink" />
                            <span className="h-1.5 w-1.5 rounded-full bg-signal animate-blink [animation-delay:0.2s]" />
                            <span className="h-1.5 w-1.5 rounded-full bg-signal animate-blink [animation-delay:0.4s]" />
                          </span>
                          <span className="truncate">{message.status || 'Pensando...'}</span>
                        </div>
                      </div>
                    ) : message.error ? (
                      <div className="flex items-start gap-2.5 rounded-2xl border border-rose/25 bg-rose/[0.07] px-4 py-3.5 text-[13.5px] leading-relaxed text-[#ffb3bc]">
                        <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                        <p>{message.content === 'Failed to fetch' ? 'Sem conexão com o servidor. Verifique a rede e tente novamente.' : message.content}</p>
                      </div>
                    ) : (
                      <div className="min-w-0">
                        <Markdown>{message.content}</Markdown>
                        {message.pending && <span className="ml-0.5 inline-block h-4 w-[7px] translate-y-0.5 rounded-[1px] bg-signal animate-blink" aria-hidden="true" />}
                      </div>
                    )}

                    {/* Rastro e ações */}
                    {!message.pending && !message.error && (
                      <>
                        {message.trace && message.trace.length > 0 && (
                          <details className="group mt-3">
                            <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-lg px-1.5 py-1 text-[11.5px] text-faint transition-colors hover:text-muted [&::-webkit-details-marker]:hidden">
                              <ChevronDown size={13} className="transition-transform group-open:rotate-180" />
                              Ver rastro de execução · {message.trace.length} {message.trace.length === 1 ? 'etapa' : 'etapas'}
                              {typeof message.tokens_in === 'number' && (message.tokens_in > 0 || (message.tokens_out ?? 0) > 0) && (
                                <span className="ml-1 text-faint/70">· {(message.tokens_in + (message.tokens_out ?? 0)).toLocaleString('pt-BR')} tokens</span>
                              )}
                            </summary>
                            <div className="mt-2 rounded-2xl border border-line bg-white/[0.018] p-3.5">
                              <ol className="space-y-3">
                                {message.trace.map((step, i) => {
                                  const agent = getAgent(step.agent);
                                  return (
                                    <li key={i} className="flex items-start gap-2.5">
                                      <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border ${step.status === 'warning' ? 'border-amber/25 text-amber' : 'border-line'}`} style={step.status === 'warning' ? undefined : { color: agent.accent }}>
                                        <Icon name={agent.icon} size={12} />
                                      </span>
                                      <div className="min-w-0 flex-1">
                                        <p className="text-[12px] font-medium text-ink">
                                          {step.title}
                                          <span className="ml-1.5 font-normal text-faint">· {agent.name}</span>
                                        </p>
                                        {step.detail && <p className="mt-0.5 text-[11.5px] leading-relaxed text-faint">{step.detail}</p>}
                                      </div>
                                      {typeof step.ms === 'number' && <span className="shrink-0 font-mono text-[10.5px] text-faint">{step.ms < 1000 ? `${step.ms} ms` : `${(step.ms / 1000).toFixed(1)} s`}</span>}
                                    </li>
                                  );
                                })}
                              </ol>
                            </div>
                          </details>
                        )}

                        <div className="mt-2.5 flex flex-wrap items-center gap-1">
                          <button
                            type="button"
                            onClick={() => sendUpFeedback(message.id)}
                            disabled={feedbackBusy === message.id}
                            className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[11.5px] transition-colors disabled:opacity-50 ${message.feedback === 'up' ? 'bg-signal/10 text-signal' : 'text-faint hover:bg-white/[0.05] hover:text-muted'}`}
                            aria-label="Marcar resposta como útil"
                            title="Resposta útil"
                          >
                            <ThumbsUp size={13} /> Útil
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setError('');
                              setCorrectingId(correctingId === message.id ? null : message.id);
                              setCorrectionText('');
                              setSaveCorrection(true);
                            }}
                            className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[11.5px] transition-colors ${message.feedback === 'down' ? 'bg-amber/10 text-amber' : 'text-faint hover:bg-white/[0.05] hover:text-muted'}`}
                            aria-label="Corrigir resposta"
                            title="Corrigir resposta"
                          >
                            <ThumbsDown size={13} /> Corrigir
                          </button>
                          <button
                            type="button"
                            onClick={() => copyMessage(message.id, message.content)}
                            className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[11.5px] text-faint transition-colors hover:bg-white/[0.05] hover:text-muted"
                            aria-label="Copiar resposta"
                            title="Copiar"
                          >
                            {copiedId === message.id ? <Check size={13} className="text-signal" /> : <Copy size={13} />}
                            {copiedId === message.id ? 'Copiada' : 'Copiar'}
                          </button>
                          <button
                            type="button"
                            onClick={() => speak(message.content, message.id)}
                            className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[11.5px] transition-colors ${speakingId === message.id ? 'bg-teal/10 text-teal' : 'text-faint hover:bg-white/[0.05] hover:text-muted'}`}
                            aria-label={speakingId === message.id ? 'Parar leitura em voz alta' : 'Ouvir resposta'}
                            title={speakingId === message.id ? 'Parar leitura' : 'Ouvir resposta'}
                          >
                            {speakingId === message.id ? <Square size={12} /> : <Volume2 size={13} />}
                            {speakingId === message.id ? 'Parar' : 'Ouvir'}
                          </button>
                          {message.created_at && <span className="ml-1 text-[10.5px] text-faint">{currentTime(message.created_at)}</span>}
                        </div>

                        {message.feedback === 'down' && message.correction && correctingId !== message.id && (
                          <p className="mt-2 rounded-xl border border-amber/20 bg-amber/[0.05] px-3 py-2 text-[12px] leading-relaxed text-[#ffe1b5]">
                            <span className="font-medium">Sua correção:</span> {message.correction}
                          </p>
                        )}

                        {correctingId === message.id && (
                          <div className="mt-3 rounded-2xl border border-line bg-white/[0.025] p-3.5">
                            <label htmlFor={`correction-${message.id}`} className="text-[12px] font-medium text-ink">
                              O que eu deveria ter feito de diferente?
                            </label>
                            <textarea
                              id={`correction-${message.id}`}
                              value={correctionText}
                              onChange={(e) => setCorrectionText(e.target.value)}
                              rows={3}
                              maxLength={1200}
                              placeholder="Ex.: prefiro respostas diretas, com um exemplo de código antes da explicação."
                              className="field mt-2 resize-none text-[13px]"
                            />
                            <label className="mt-2.5 flex cursor-pointer items-start gap-2 text-[12px] leading-relaxed text-muted">
                              <input
                                type="checkbox"
                                checked={saveCorrection}
                                onChange={(e) => setSaveCorrection(e.target.checked)}
                                className="mt-0.5 h-3.5 w-3.5 accent-[var(--color-signal)]"
                              />
                              Guardar esta correção como preferência na memória de longo prazo (você pode apagar depois).
                            </label>
                            <div className="mt-3 flex flex-wrap items-center gap-2">
                              <button type="button" onClick={() => submitCorrection(message.id)} disabled={feedbackBusy === message.id} className="btn btn-primary btn-sm">
                                {feedbackBusy === message.id ? <Loader2 size={13} className="spin" /> : <Check size={13} />}
                                Enviar correção
                              </button>
                              <button type="button" onClick={() => setCorrectingId(null)} className="btn btn-ghost btn-sm">
                                Cancelar
                              </button>
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                ),
              )}
              <div className="h-2" aria-hidden="true" />
            </div>
          )}
        </div>
      </div>

      {/* Composer */}
      <div className="shrink-0 border-t border-line bg-bg/92 px-3 pb-3 pt-3 backdrop-blur-xl sm:px-6 sm:pb-4">
        <div className="mx-auto w-full max-w-3xl">
          {error && (
            <div className="mb-2.5 flex items-start justify-between gap-2 rounded-xl border border-rose/25 bg-rose/[0.08] px-3 py-2 text-[12px] leading-relaxed text-[#ffb3bc]" role="alert">
              <span className="flex items-start gap-2"><AlertTriangle size={13} className="mt-0.5 shrink-0" />{error}</span>
              <button type="button" onClick={() => setError('')} aria-label="Fechar erro" className="shrink-0 rounded p-0.5 hover:bg-white/[0.06]"><X size={12} /></button>
            </div>
          )}

          {attachments.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-1.5">
              {attachments.map((att) => (
                <span key={att.id} className="inline-flex max-w-full items-center gap-1.5 rounded-xl border border-line bg-white/[0.035] py-1.5 pl-2.5 pr-1.5 text-[12px] text-muted">
                  {att.kind === 'image' ? <ImageIcon size={13} className="shrink-0 text-teal" /> : <FileText size={13} className="shrink-0 text-teal" />}
                  <span className="max-w-[150px] truncate">{att.name}</span>
                  <button type="button" onClick={() => setAttachments((prev) => prev.filter((a) => a.id !== att.id))} className="rounded-md p-1 text-faint hover:bg-white/[0.07] hover:text-ink" aria-label={`Remover ${att.name}`}>
                    <X size={12} />
                  </button>
                </span>
              ))}
            </div>
          )}

          <div className="rounded-[22px] border border-line bg-panel2/85 p-2 transition-colors focus-within:border-signal/35">
            <textarea
              ref={textareaRef}
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                autoGrow();
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void sendMessage();
                }
              }}
              rows={1}
              maxLength={12000}
              placeholder={`Mensagem para ${mod.name}...`}
              className="max-h-[168px] w-full resize-none bg-transparent px-2.5 pb-1.5 pt-2 text-[14.5px] leading-relaxed text-ink outline-none placeholder:text-faint"
              aria-label="Mensagem"
            />
            <div className="flex items-center gap-1">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/png,image/jpeg,image/webp,image/gif,.csv,.tsv,.txt,.md,.json,.js,.mjs,.ts,.tsx,.jsx,.py,.html,.css,.xml,.yml,.yaml,.sql,.sh"
                className="hidden"
                onChange={(e) => handleFiles(e.target.files)}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading || sending || attachments.length >= 4}
                className="rounded-xl p-2 text-faint transition-colors hover:bg-white/[0.05] hover:text-ink disabled:opacity-40"
                aria-label="Anexar arquivo"
                title="Anexar arquivo (imagem, CSV, texto, código)"
              >
                {uploading ? <Loader2 size={17} className="spin" /> : <Paperclip size={17} />}
              </button>
              <button
                type="button"
                onClick={toggleVoiceInput}
                className={`relative rounded-xl p-2 transition-colors ${listening ? 'bg-rose/15 text-rose' : 'text-faint hover:bg-white/[0.05] hover:text-ink'}`}
                aria-label={listening ? 'Parar ditado por voz' : 'Ditar mensagem por voz'}
                title={listening ? 'Parar ditado' : 'Ditar por voz'}
              >
                <Mic size={17} />
                {listening && <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-rose animate-pulse-soft" />}
              </button>
              <span className="ml-1 hidden items-center gap-1.5 text-[11px] text-faint sm:flex">
                {listening ? <span className="text-rose">Ouvindo...</span> : sending ? <span className="text-signal">A EIDRA está respondendo...</span> : <><kbd className="rounded border border-line bg-white/[0.03] px-1.5 py-0.5 font-sans text-[10px] text-faint">Enter</kbd> envia · <kbd className="rounded border border-line bg-white/[0.03] px-1.5 py-0.5 font-sans text-[10px] text-faint">Shift + Enter</kbd> nova linha</>}
              </span>
              <div className="ml-auto flex items-center gap-2">
                {sending ? (
                  <button type="button" onClick={stopSending} className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white/[0.05] px-3 py-2 text-[12.5px] text-muted transition-colors hover:border-line2 hover:text-ink" aria-label="Parar resposta">
                    <Square size={12} />
                    Parar
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void sendMessage()}
                    disabled={!input.trim() || uploading}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-signal text-[#0a0d07] transition-all hover:bg-[#d4ff85] active:scale-95 disabled:cursor-not-allowed disabled:bg-white/[0.07] disabled:text-faint"
                    aria-label="Enviar mensagem"
                    title="Enviar"
                  >
                    <ArrowUp size={18} strokeWidth={2.4} />
                  </button>
                )}
              </div>
            </div>
          </div>
          <p className="mt-2 hidden text-center text-[10.5px] text-faint sm:block">
            A EIDRA pode cometer erros. Verifique informações importantes e use “Corrigir” para me ensinar com a sua autorização.
          </p>
        </div>
      </div>

      {/* Gaveta de histórico */}
      {historyOpen && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Histórico de conversas">
          <button type="button" className="absolute inset-0 bg-black/65 backdrop-blur-sm" aria-label="Fechar histórico" onClick={() => setHistoryOpen(false)} />
          <div className="absolute inset-y-0 left-0 flex w-[86%] max-w-[340px] flex-col border-r border-line bg-panel shadow-2xl animate-fade-up">
            <div className="flex items-center justify-between border-b border-line px-4 py-4">
              <div>
                <p className="text-[14px] font-medium text-white">Conversas</p>
                <p className="text-[11.5px] text-faint">{historyList.length} no histórico</p>
              </div>
              <button type="button" onClick={() => setHistoryOpen(false)} className="rounded-xl p-2 text-faint hover:bg-white/[0.05] hover:text-ink" aria-label="Fechar">
                <X size={17} />
              </button>
            </div>
            <div className="p-3">
              <a href="/app/chat" onClick={() => setHistoryOpen(false)} className="btn btn-primary w-full">
                <Plus size={15} /> Nova conversa
              </a>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
              {historyList.length === 0 ? (
                <p className="px-3 py-6 text-center text-[13px] text-faint">Nenhuma conversa ainda.</p>
              ) : (
                historyList.map((c) => {
                  const m = getModule(c.module);
                  const active = c.id === conversationId;
                  return (
                    <Link
                      key={c.id}
                      href={`/app/chat/${c.id}`}
                      onClick={() => setHistoryOpen(false)}
                      className={`mb-0.5 flex items-start gap-2.5 rounded-xl px-2.5 py-2.5 transition-colors ${active ? 'bg-white/[0.07]' : 'hover:bg-white/[0.04]'}`}
                    >
                      <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line" style={{ color: m.accent }}>
                        <Icon name={m.icon} size={14} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium text-ink">{c.id === conversationId ? conversationTitle : c.title}</span>
                        <span className="block text-[11px] text-faint">{m.name} · {timeAgo(c.updated_at)}</span>
                      </span>
                    </Link>
                  );
                })
              )}
            </div>
            <div className="border-t border-line p-3">
              <Link href="/app/conversations" onClick={() => setHistoryOpen(false)} className="btn btn-ghost w-full">
                Gerenciar todas as conversas
              </Link>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
