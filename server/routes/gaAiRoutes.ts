import { GoogleGenAI } from '@google/genai';
import express, { type Request, type Response } from 'express';

export const gaAiRouter = express.Router();

let cachedClient: GoogleGenAI | null = null;
let cachedApiKey: string | undefined;

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  if (cachedClient && cachedApiKey === apiKey) {
    return cachedClient;
  }
  cachedApiKey = apiKey;
  cachedClient = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
  return cachedClient;
}

interface ChatMessageInput {
  role: 'user' | 'assistant';
  text: string;
}

gaAiRouter.post('/chat', async (req: Request, res: Response) => {
  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error: 'Layanan GA AI belum dikonfigurasi. Silakan periksa API key di panel Settings > Secrets.',
    });
    return;
  }

  const rawMessages = Array.isArray(req.body?.messages) ? (req.body.messages as ChatMessageInput[]) : [];
  const rawPrompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
  const contextSummary = typeof req.body?.contextSummary === 'string' ? req.body.contextSummary.trim() : '';

  const messages: ChatMessageInput[] =
    rawMessages.length > 0
      ? rawMessages
          .filter((m) => (m?.role === 'user' || m?.role === 'assistant') && typeof m?.text === 'string' && m.text.trim())
          .slice(-12)
          .map((m) => ({ role: m.role, text: m.text.trim() }))
      : rawPrompt
        ? [{ role: 'user', text: rawPrompt }]
        : [];

  if (messages.length === 0) {
    res.status(400).json({ error: 'Pesan pertanyaan tidak boleh kosong.' });
    return;
  }

  const systemInstruction = [
    'Anda adalah GA AI, asisten operasional General Affairs resmi untuk Mayapada Hospital Kuningan (Jl. H. R. Rasuna Said Kav C-18, Jakarta Selatan).',
    'Jawab selalu dalam Bahasa Indonesia yang sopan, ringkas, terstruktur, dan langsung dapat ditindaklanjuti.',
    'Bantu analisis operasional: armada kendaraan & ambulans, jadwal servis/pencucian, pajak/KIR/GPS/SIM driver, pemakaian kartu RFID (BBM) & kartu elektronik (tol/parkir), facility tour, hygiene, cleaning service, linen & laundry, security, serta SLA/KPI GA.',
    'Jika pengguna menanyakan status data saat ini, gunakan ringkasan konteks dashboard yang diberikan secara akurat dan jangan mengarang angka yang tidak ada.',
    contextSummary ? `\nKonteks Dashboard Saat Ini:\n${contextSummary}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const input =
      messages.length === 1
        ? messages[0].text
        : messages.map((m) => ({
            type: m.role === 'user' ? ('user_input' as const) : ('model_output' as const),
            content: [{ type: 'text' as const, text: m.text }],
          }));

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input,
      system_instruction: systemInstruction,
      generation_config: {
        thinking_level: 'low',
      },
      store: false,
    });

    const reply = interaction.output_text?.trim();
    if (!reply) {
      res.status(502).json({ error: 'GA AI tidak menghasilkan jawaban. Silakan coba ulangi pertanyaan Anda.' });
      return;
    }

    res.json({ reply });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Terjadi gangguan saat menghubungi layanan GA AI.';
    const lower = message.toLowerCase();
    if (lower.includes('api_key_invalid') || lower.includes('permission_denied') || lower.includes('403')) {
      res.status(401).json({
        error: 'API key GA AI tidak valid atau belum aktif. Silakan periksa di panel Settings > Secrets.',
      });
      return;
    }
    if (lower.includes('resource_exhausted') || lower.includes('429')) {
      res.status(429).json({
        error: 'Kuota GA AI sedang penuh. Silakan tunggu beberapa saat atau tingkatkan API key di Settings > Secrets.',
      });
      return;
    }
    res.status(500).json({ error: `Gagal memproses permintaan GA AI: ${message}` });
  }
});
