import { AnimatePresence, motion } from 'framer-motion';
import { Bot, Loader2, Send, Sparkles, Trash2, User, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  error?: boolean;
}

interface GaAiAssistantModalProps {
  open: boolean;
  onClose: () => void;
  contextSummary: string;
  userName?: string;
}

const QUICK_PROMPTS = [
  'Ringkas kondisi operasional & pengingat prioritas hari ini',
  'Apa saja yang perlu ditindaklanjuti di Rapor Kendaraan?',
  'Berikan saran efisiensi biaya BBM RFID & kartu tol armada',
  'Buat poin laporan singkat rapat pagi GA Operations',
];

export function GaAiAssistantModal({
  open,
  onClose,
  contextSummary,
  userName,
}: GaAiAssistantModalProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 120);
    }
  }, [open]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  const sendMessage = async (textToSend: string) => {
    const trimmed = textToSend.trim();
    if (!trimmed || loading) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: trimmed,
    };

    const historyForApi = [...messages, userMsg]
      .filter((m) => !m.error)
      .slice(-12)
      .map((m) => ({ role: m.role, text: m.text }));

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setLoading(true);

    try {
      const res = await fetch('/api/ga-ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: historyForApi,
          contextSummary,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { reply?: string; error?: string };
      if (!res.ok || !data.reply) {
        setMessages((prev) => [
          ...prev,
          {
            id: `e-${Date.now()}`,
            role: 'assistant',
            text: data.error || 'Gagal mendapatkan jawaban dari GA AI. Silakan coba lagi.',
            error: true,
          },
        ]);
        return;
      }
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: data.reply!,
        },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          text: 'Koneksi ke layanan GA AI terganggu. Pastikan server aktif lalu coba kembali.',
          error: true,
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendMessage(input);
  };

  return (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-slate-950/60 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Asisten Operasional GA AI"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl h-[min(620px,calc(100vh-1.5rem))] rounded-2xl overflow-hidden bg-white/95 dark:bg-[#0B172E]/95 backdrop-blur-2xl border border-white/60 dark:border-sky-400/25 shadow-[0_24px_60px_-12px_rgba(7,26,51,0.45)] flex flex-col"
          >
            {/* Header */}
            <div className="px-4 py-3.5 bg-gradient-to-r from-[#0D3B7A] via-[#1D63B8] to-[#16803C] text-white flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-white/18 backdrop-blur-md border border-white/30 flex items-center justify-center shrink-0">
                  <Sparkles className="w-4.5 h-4.5 text-cyan-100" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-bold leading-tight truncate">
                    GA AI — Asisten Operasional
                  </h2>
                  <p className="text-[11px] text-sky-100/90 truncate">
                    Mayapada Hospital Kuningan • Analisis &amp; Ringkasan Real-Time
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {messages.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setMessages([])}
                    title="Bersihkan percakapan"
                    className="p-2 rounded-xl bg-white/15 hover:bg-white/25 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Tutup GA AI"
                  className="p-2 rounded-xl bg-white/15 hover:bg-white/25 transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-3.5 sm:p-4 space-y-3 bg-gradient-to-b from-sky-50/40 to-white/60 dark:from-[#081326] dark:to-[#0B172E]">
              {messages.length === 0 ? (
                <div className="space-y-4 py-4">
                  <div className="text-center space-y-1.5 max-w-md mx-auto">
                    <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#0D3B7A] via-[#1D63B8] to-[#16803C] text-white flex items-center justify-center mx-auto shadow-md">
                      <Bot className="w-6 h-6" />
                    </div>
                    <h3 className="text-sm font-bold text-[#0D3B7A] dark:text-white">
                      Halo{userName ? `, ${userName}` : ''}! Ada yang bisa dibantu?
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Tanyakan ringkasan pengingat kendaraan, evaluasi BBM &amp; tol, SLA divisi, atau saran operasional General Affairs.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {QUICK_PROMPTS.map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => void sendMessage(q)}
                        className="text-left p-3 rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-white/90 dark:bg-slate-900/70 hover:border-[#1D63B8] dark:hover:border-sky-400 hover:bg-sky-50/70 dark:hover:bg-sky-950/30 transition text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((m) => (
                  <div
                    key={m.id}
                    className={`flex items-start gap-2.5 ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                  >
                    {m.role === 'assistant' && (
                      <div
                        className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                          m.error
                            ? 'bg-rose-100 text-rose-600 dark:bg-rose-950/60 dark:text-rose-300'
                            : 'bg-gradient-to-br from-[#0D3B7A] to-[#16803C] text-white'
                        }`}
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                      </div>
                    )}
                    <div
                      className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                        m.role === 'user'
                          ? 'bg-gradient-to-r from-[#0D3B7A] to-[#1D63B8] text-white rounded-tr-sm shadow-sm'
                          : m.error
                            ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-200 border border-rose-200 dark:border-rose-800 rounded-tl-sm'
                            : 'bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 border border-slate-200/80 dark:border-slate-700/80 rounded-tl-sm shadow-xs'
                      }`}
                    >
                      {m.text}
                    </div>
                    {m.role === 'user' && (
                      <div className="w-7 h-7 rounded-lg bg-[#0D3B7A]/12 dark:bg-sky-400/20 text-[#0D3B7A] dark:text-sky-200 flex items-center justify-center shrink-0 mt-0.5">
                        <User className="w-3.5 h-3.5" />
                      </div>
                    )}
                  </div>
                ))
              )}

              {loading && (
                <div className="flex items-center gap-2.5">
                  <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-[#0D3B7A] to-[#16803C] text-white flex items-center justify-center shrink-0">
                    <Sparkles className="w-3.5 h-3.5" />
                  </div>
                  <div className="px-3.5 py-2.5 rounded-2xl rounded-tl-sm bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700/80 text-xs text-slate-500 dark:text-slate-300 inline-flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1D63B8]" />
                    <span>Menganalisis data operasional...</span>
                  </div>
                </div>
              )}
              <div ref={endRef} />
            </div>

            {/* Footer Input */}
            <form
              onSubmit={handleSubmit}
              className="p-3 bg-white dark:bg-[#0B172E] border-t border-slate-200/80 dark:border-slate-800 flex items-center gap-2 shrink-0"
            >
              <input
                ref={inputRef}
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Tulis pertanyaan seputar operasional GA MHKN..."
                disabled={loading}
                className="flex-1 min-w-0 px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#1D63B8] focus:ring-2 focus:ring-[#1D63B8]/20"
              />
              <button
                type="submit"
                disabled={loading || !input.trim()}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-gradient-to-r from-[#0D3B7A] via-[#1D63B8] to-[#16803C] text-white text-xs font-bold shadow-sm hover:brightness-110 transition disabled:opacity-50 cursor-pointer shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Kirim</span>
              </button>
            </form>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
