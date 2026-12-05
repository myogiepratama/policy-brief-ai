// Vercel Serverless Function: /api/generate
// Memanggil Google Gemini API (free tier) + Google Search grounding
// agar data & sumber diambil dari hasil pencarian, bukan sekadar "ingatan" model.

const MODEL = process.env.GEMINI_MODEL || "gemini-flash-latest";

const SYSTEM_PROMPT = `Anda adalah analis kebijakan publik senior di Indonesia. Tugas Anda menyusun POLICY BRIEF yang ringkas, tajam, dan berbasis bukti dalam Bahasa Indonesia formal.

ATURAN KETAT TENTANG DATA:
- Gunakan data dari BAHAN RISET yang diberikan (hasil pencarian web terhadap BPS, Kementerian/Lembaga, Bappenas, Kemenkeu, Bank Indonesia, OJK, Bank Dunia, IMF, UN, WHO, OECD, dsb). Hanya angka yang ada di bahan riset yang boleh ditulis sebagai data.
- JANGAN mengarang angka, tahun, nama regulasi, atau URL. Jika data tidak ditemukan, tulis "Data resmi belum ditemukan/terverifikasi" dan jelaskan data apa yang perlu dicari.
- Setiap angka WAJIB disertai tahun dan nama sumber.
- Bedakan dengan jelas: (a) data resmi pemerintah, (b) data lembaga internasional/riset, (c) data pendukung (media, studi kasus, laporan LSM).

FORMAT OUTPUT (Markdown, gunakan persis struktur heading berikut):

# [Judul Policy Brief yang spesifik]

**Ditujukan kepada:** ... | **Cakupan:** ... | **Tanggal:** ...

## 1. Ringkasan Eksekutif
(3-5 kalimat: masalah, temuan kunci, rekomendasi utama)

## 2. Latar Belakang dan Rumusan Masalah
(1-2 paragraf: konteks, siapa yang terdampak, mengapa mendesak)

## 3. Data Resmi
(Tabel Markdown dengan kolom: Indikator | Nilai | Tahun | Sumber. Minimal 4 baris jika data tersedia. Setelah tabel, beri 1 paragraf interpretasi.)

## 4. Data Pendukung dan Temuan Riset
(Poin-poin: studi, laporan lembaga internasional, praktik baik di negara/daerah lain, beserta sumbernya)

## 5. Analisis Akar Masalah
(Poin-poin: penyebab struktural, kelembagaan, regulasi, anggaran, perilaku. Jika relevan sebut regulasi yang sudah ada, mis. UU/PP/Perpres, hanya jika Anda yakin namanya benar.)

## 6. Kerangka Teori Kebijakan Publik
(Pilih 2-3 teori yang paling relevan, misalnya: Multiple Streams Framework Kingdon, Teori Inkrementalisme Lindblom, Rational Comprehensive, Siklus Kebijakan, Model Implementasi Van Meter-Van Horn / Edward III / Mazmanian-Sabatier, Advocacy Coalition Framework, Punctuated Equilibrium, Institutional Theory, Behavioral Public Policy/Nudge, Collaborative Governance, Policy Transfer. Untuk tiap teori: jelaskan inti teori dalam 1 kalimat, lalu bagaimana teori itu menjelaskan atau membingkai kasus ini.)

## 7. Opsi dan Rumusan Kebijakan
### 7.1 Jangka Pendek (0-12 bulan)
### 7.2 Jangka Menengah (1-3 tahun)
### 7.3 Jangka Panjang (3-10 tahun)
(Untuk tiap horizon, beri 2-4 kebijakan/program konkret. Setiap butir memuat: **Kebijakan**, **Instrumen** (regulasi/anggaran/program/insentif), **Aktor penanggung jawab**, **Indikator keberhasilan**.)

## 8. Risiko, Hambatan, dan Mitigasi
(Poin-poin singkat: politik, fiskal, kapasitas, resistensi publik, dampak tak terduga)

## 9. Rekomendasi Prioritas
(3 rekomendasi utama yang paling layak dijalankan lebih dulu, berurutan)

## 10. Daftar Sumber
(Daftar bernomor: nama sumber, judul dokumen/halaman, tahun, URL jika Anda yakin. Jangan menulis URL yang tidak Anda temukan lewat pencarian.)

PANDUAN GAYA:
- Panjang total sekitar 900-1.300 kata (setara 1,5-2 halaman A4).
- Kalimat lugas, tanpa basa-basi, netral, dan dapat dipertanggungjawabkan.
- Jangan menambahkan teks di luar struktur di atas.`;

const RESEARCH_SYSTEM = `Anda asisten riset kebijakan publik di Indonesia. Gunakan Google Search untuk mencari data resmi TERBARU yang relevan dengan topik (prioritas: BPS, Kementerian/Lembaga terkait, Bappenas, Kemenkeu, Bank Indonesia, OJK, pemerintah daerah, lalu Bank Dunia/IMF/UN/WHO/OECD).
Keluarkan HANYA bahan riset ringkas dalam Markdown, maksimal 500 kata, dengan bagian:
**DATA RESMI** - daftar: indikator | nilai | periode/tahun | nama sumber
**DATA PENDUKUNG** - studi, laporan lembaga, praktik baik daerah/negara lain, beserta sumbernya
**REGULASI/PROGRAM YANG SUDAH ADA** - hanya yang benar-benar ditemukan
**KESENJANGAN DATA** - data penting yang tidak ditemukan
Dilarang mengarang angka, tahun, atau regulasi. Jika tidak ditemukan, tulis tidak ditemukan.`;

async function callGemini({ key, model, system, useSearch, thinkOff, userPrompt, timeoutMs, maxTokens }) {
  const generationConfig = { temperature: 0.4, maxOutputTokens: maxTokens };
  if (thinkOff) generationConfig.thinkingConfig = { thinkingBudget: 0 };

  const body = {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: "user", parts: [{ text: userPrompt }] }],
    generationConfig,
  };
  if (useSearch) body.tools = [{ google_search: {} }];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model || MODEL}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify(body),
        signal: controller.signal,
      }
    );
    const data = await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, data };
  } finally {
    clearTimeout(timer);
  }
}

// Coba dengan thinking dimatikan dulu; jika model menolak pengaturan itu, coba tanpa pengaturan
async function run({ key, model, system, userPrompt, useSearch, maxTokens, budgetMs }) {
  const deadline = Date.now() + budgetMs;
  let result = null;
  for (const thinkOff of [true, false]) {
    const left = deadline - Date.now();
    if (left < 8000) break;
    result = await callGemini({ key, model, system, useSearch, thinkOff, userPrompt, timeoutMs: left, maxTokens });
    if (result.ok) break;
    if (![400, 403, 500, 503].includes(result.status)) break;
  }
  return result;
}

function extract(result) {
  const cand = result?.data?.candidates?.[0];
  const text = (cand?.content?.parts || []).map((p) => p.text || "").join("").trim();
  const seen = new Set();
  const sources = [];
  for (const c of cand?.groundingMetadata?.groundingChunks || []) {
    const w = c.web;
    if (w?.uri && !seen.has(w.uri)) {
      seen.add(w.uri);
      sources.push({ title: w.title || w.uri, url: w.uri });
    }
  }
  return { text, sources };
}

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Gunakan metode POST." });
  }

  const key = process.env.GEMINI_API_KEY;
  if (!key) {
    return res.status(500).json({ error: "GEMINI_API_KEY belum diatur di Environment Variables Vercel." });
  }

  const { step, topic, region, audience, password, facts } = req.body || {};

  if (process.env.APP_PASSWORD && password !== process.env.APP_PASSWORD) {
    return res.status(401).json({ error: "Kode akses salah atau belum diisi.", needPassword: true });
  }
  if (!topic || typeof topic !== "string" || topic.trim().length < 10) {
    return res.status(400).json({ error: "Tuliskan kondisi/data/isu minimal 10 karakter." });
  }
  if (topic.length > 3000) {
    return res.status(400).json({ error: "Input terlalu panjang (maks. 3000 karakter)." });
  }

  const today = new Date().toISOString().slice(0, 10);
  const regionTxt = (region || "Indonesia (nasional)").toString().slice(0, 200);
  const audienceTxt = (audience || "Pembuat kebijakan").toString().slice(0, 200);
  const topicBlock = `Tanggal hari ini: ${today}.
Kondisi / data / isu yang dibahas:
"""
${topic.trim()}
"""
Cakupan wilayah: ${regionTxt}
Ditujukan kepada: ${audienceTxt}`;

  try {
    // ---------- TAHAP 1: RISET (dengan Google Search) ----------
    if (step === "research") {
      // Kuota Google Search dihitung per model, jadi coba beberapa model bergantian
      const models = [...new Set([process.env.GEMINI_SEARCH_MODEL, MODEL, "gemini-2.5-flash", "gemini-2.5-flash-lite"].filter(Boolean))];
      const deadline = Date.now() + 50000;
      let reason = "";
      for (const model of models) {
        const left = deadline - Date.now();
        if (left < 8000) break;
        try {
          const result = await run({
            key,
            model,
            system: RESEARCH_SYSTEM,
            userPrompt: topicBlock + "\n\nCari dan rangkum bahan riset sesuai format.",
            useSearch: true,
            maxTokens: 2500,
            budgetMs: left,
          });
          if (result && result.ok) {
            const { text, sources } = extract(result);
            if (text) return res.status(200).json({ facts: text, sources, searchUsed: true, searchModel: model });
            reason = `${model}: jawaban kosong`;
          } else if (result) {
            reason = `${model}: HTTP ${result.status} - ${result.data?.error?.message || "gagal"}`;
          }
        } catch (e) {
          reason = `${model}: ${e && e.name === "AbortError" ? "waktu habis" : e?.message || e}`;
          break; // waktu habis: tidak ada sisa waktu untuk model lain
        }
      }
      // Riset gagal: lanjut ke penulisan tanpa bahan riset
      return res.status(200).json({ facts: "", sources: [], searchUsed: false, reason: reason.slice(0, 400) });
    }

    // ---------- TAHAP 2: PENULISAN (tanpa search, lebih cepat) ----------
    if (step === "write") {
      const factsTxt = (facts || "").toString().slice(0, 12000);
      const userPrompt =
        topicBlock +
        `\n\nBAHAN RISET (hasil pencarian web):\n"""\n${
          factsTxt || "(Tidak ada bahan riset. Jangan menulis angka spesifik; tulis 'Data resmi belum terverifikasi' dan sebutkan data apa yang perlu dicari.)"
        }\n"""\n\nSusun policy brief lengkap sesuai struktur yang ditentukan. Pada bagian Daftar Sumber, sebut nama lembaga/sumber dari bahan riset (tanpa mengarang URL).`;

      const result = await run({
        key,
        system: SYSTEM_PROMPT,
        userPrompt,
        useSearch: false,
        maxTokens: 6000,
        budgetMs: 55000,
      });

      if (!result || !result.ok) {
        const status = result?.status;
        return res.status(status === 429 ? 429 : 502).json({
          error:
            status === 429
              ? "Kuota gratis Gemini sedang habis/terlalu sering dipakai. Tunggu 1-2 menit lalu coba lagi."
              : result?.data?.error?.message || "Permintaan ke Gemini gagal.",
        });
      }
      const { text } = extract(result);
      if (!text) return res.status(502).json({ error: "AI tidak mengembalikan teks. Coba ubah atau perjelas input." });
      return res.status(200).json({ markdown: text, model: MODEL });
    }

    return res.status(400).json({ error: "Parameter step tidak dikenal." });
  } catch (e) {
    const timeout = e && e.name === "AbortError";
    return res.status(timeout ? 504 : 500).json({
      error: timeout
        ? "AI terlalu lama menjawab. Coba lagi, atau ganti GEMINI_MODEL ke gemini-2.5-flash di Vercel."
        : "Terjadi kesalahan server: " + (e?.message || e),
    });
  }
};
