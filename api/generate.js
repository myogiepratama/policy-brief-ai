// Vercel Serverless Function: /api/generate
// Memanggil Google Gemini API (free tier) + Google Search grounding
// agar data & sumber diambil dari hasil pencarian, bukan sekadar "ingatan" model.

const MODEL = process.env.GEMINI_MODEL || "gemini-flash-latest";

const SYSTEM_PROMPT = `Anda adalah analis kebijakan publik senior di Indonesia. Tugas Anda menyusun POLICY BRIEF yang ringkas, tajam, dan berbasis bukti dalam Bahasa Indonesia formal.

ATURAN KETAT TENTANG DATA:
- Gunakan Google Search untuk mencari data resmi terbaru (prioritas: BPS, Kementerian/Lembaga terkait, Bappenas, Kemenkeu, Bank Indonesia, OJK, Kemenkes, Kemendikbudristek, KLHK, BNPB, Bank Dunia, IMF, UN/UNDP, WHO, OECD, dsb).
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

async function callGemini({ key, useSearch, thinkOff, userPrompt, timeoutMs }) {
  const generationConfig = { temperature: 0.4, maxOutputTokens: 6000 };
  // Matikan "thinking" agar jauh lebih cepat (tidak semua model mendukung; ada fallback di bawah)
  if (thinkOff) generationConfig.thinkingConfig = { thinkingBudget: 0 };

  const body = {
    systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
    contents: [{ role: "user", parts: [{ text: userPrompt }] }],
    generationConfig,
  };
  if (useSearch) body.tools = [{ google_search: {} }];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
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

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Gunakan metode POST." });
  }

  const key = process.env.GEMINI_API_KEY;
  if (!key) {
    return res
      .status(500)
      .json({ error: "GEMINI_API_KEY belum diatur di Environment Variables Vercel." });
  }

  const { topic, region, audience, password } = req.body || {};

  // Kode akses opsional agar kuota gratis Anda tidak dipakai orang lain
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
  const userPrompt = `Tanggal hari ini: ${today}.
Kondisi / data / isu yang dibahas:
"""
${topic.trim()}
"""
Cakupan wilayah: ${(region || "Indonesia (nasional)").toString().slice(0, 200)}
Ditujukan kepada: ${(audience || "Pembuat kebijakan").toString().slice(0, 200)}

Susun policy brief lengkap sesuai struktur yang ditentukan.`;

  try {
    // Urutan percobaan: (search + thinking off) -> (search) -> (tanpa search + thinking off) -> (polos)
    const attempts = [
      { useSearch: true, thinkOff: true },
      { useSearch: true, thinkOff: false },
      { useSearch: false, thinkOff: true },
      { useSearch: false, thinkOff: false },
    ];
    const deadline = Date.now() + 270000; // total maks. 270 detik
    let result = null;
    let searchUsed = true;

    for (const a of attempts) {
      const left = deadline - Date.now();
      if (left < 15000) break;
      result = await callGemini({ key, ...a, userPrompt, timeoutMs: left });
      searchUsed = a.useSearch;
      if (result.ok) break;
      if (![400, 403, 429, 500, 503].includes(result.status)) break;
    }

    if (!result) {
      return res.status(504).json({ error: "Waktu habis. Coba lagi." });
    }

    if (!result.ok) {
      const msg = result.data?.error?.message || "Permintaan ke Gemini gagal.";
      return res.status(result.status === 429 ? 429 : 502).json({
        error:
          result.status === 429
            ? "Kuota gratis Gemini sedang habis/terlalu sering dipakai. Tunggu 1 menit lalu coba lagi."
            : msg,
      });
    }

    const cand = result.data?.candidates?.[0];
    const text = (cand?.content?.parts || []).map((p) => p.text || "").join("").trim();
    if (!text) {
      return res.status(502).json({ error: "AI tidak mengembalikan teks. Coba ubah atau perjelas input." });
    }

    // Sumber nyata dari hasil pencarian Google
    const chunks = cand?.groundingMetadata?.groundingChunks || [];
    const seen = new Set();
    const sources = [];
    for (const c of chunks) {
      const w = c.web;
      if (w?.uri && !seen.has(w.uri)) {
        seen.add(w.uri);
        sources.push({ title: w.title || w.uri, url: w.uri });
      }
    }

    return res.status(200).json({ markdown: text, sources, searchUsed, model: MODEL });
  } catch (e) {
    const timeout = e && e.name === "AbortError";
    return res.status(timeout ? 504 : 500).json({
      error: timeout ? "Waktu habis (AI terlalu lama menjawab). Coba lagi atau persingkat input." : "Terjadi kesalahan server: " + (e?.message || e),
    });
  }
};
