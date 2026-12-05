// Composer — Pikiran v2 (tahap 3).
// Tulis status teks saja (tanpa lampiran, blueprint §0): batas 2.000
// karakter + penghitung, 8 perasaan (blueprint §3.4), peringatan konten,
// visibilitas Publik / Hanya pengikut. Error server tampil lewat toast.

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { api, FEELINGS } from "../api";
import type { Feeling, Post } from "../api";
import { ApiError } from "../api";
import { toast } from "./Toast";

export const MAX_CONTENT = 2000;

/** Panjang maksimum topik bebas (tahap 3b, blueprint §0 poin 8). */
export const MAX_TOPIC = 50;

/** Field composer yang dipakai ulang editor inline PostCard. */
export function ComposerFields({
  content,
  onContentChange,
  topic,
  onTopicChange,
  feeling,
  onFeelingChange,
  contentWarning,
  onContentWarningChange,
  visibility,
  onVisibilityChange,
  focusSignal = 0,
}: {
  content: string;
  onContentChange: (v: string) => void;
  /** Topik bebas penulis ("" = tanpa topik). */
  topic: string;
  onTopicChange: (v: string) => void;
  feeling: Feeling | null;
  onFeelingChange: (v: Feeling | null) => void;
  contentWarning: boolean;
  onContentWarningChange: (v: boolean) => void;
  visibility: "public" | "followers";
  onVisibilityChange: (v: "public" | "followers") => void;
  /** Bila naik (>0), fokuskan textarea. Dipakai nav "Tulis" (?compose=1). */
  focusSignal?: number;
}) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (focusSignal > 0) textareaRef.current?.focus();
  }, [focusSignal]);

  return (
    <div className="composer-fields">
      <label className="field">
        <span className="field-label sr-only">Ceritakan apa yang kamu rasakan</span>
        <textarea
          ref={textareaRef}
          className="field-input composer-textarea"
          value={content}
          onChange={(e) => onContentChange(e.target.value.slice(0, MAX_CONTENT))}
          placeholder="Ceritakan apa yang kamu rasakan…"
          rows={4}
          maxLength={MAX_CONTENT}
        />
      </label>
      <div className="composer-counter muted small" aria-live="polite">
        {content.length}/{MAX_CONTENT} karakter
      </div>

      <label className="field">
        <span className="field-label">Topik (opsional)</span>
        <input
          className="field-input"
          type="text"
          value={topic}
          onChange={(e) => onTopicChange(e.target.value.slice(0, MAX_TOPIC))}
          placeholder="Pekerjaan, Patah Hati, Keluarga"
          maxLength={MAX_TOPIC}
        />
        <span className="field-hint">
          Tulis bebas tentang apa ceritamu — kosongkan bila tanpa topik. {MAX_TOPIC - topic.length}{" "}
          karakter tersisa.
        </span>
      </label>

      <fieldset className="composer-fieldset">
        <legend className="field-label">Perasaanmu saat ini (opsional)</legend>
        <div className="chip-row" role="group" aria-label="Pilih perasaan">
          {FEELINGS.map((f) => (
            <button
              key={f.value}
              type="button"
              className={`chip chip-selectable${feeling === f.value ? " chip-selected" : ""}`}
              aria-pressed={feeling === f.value}
              onClick={() => onFeelingChange(feeling === f.value ? null : f.value)}
            >
              {f.label}
            </button>
          ))}
        </div>
      </fieldset>

      <label className="checkbox-row">
        <input
          type="checkbox"
          checked={contentWarning}
          onChange={(e) => onContentWarningChange(e.target.checked)}
        />
        <span>
          Peringatan konten — sembunyikan isi di balik tombol “Tampilkan” karena ceritanya berat
        </span>
      </label>

      <fieldset className="composer-fieldset">
        <legend className="field-label">Siapa yang bisa melihat?</legend>
        <div className="chip-row" role="group" aria-label="Pilih visibilitas">
          <button
            type="button"
            className={`chip chip-selectable${visibility === "public" ? " chip-selected" : ""}`}
            aria-pressed={visibility === "public"}
            onClick={() => onVisibilityChange("public")}
          >
            Publik
          </button>
          <button
            type="button"
            className={`chip chip-selectable${visibility === "followers" ? " chip-selected" : ""}`}
            aria-pressed={visibility === "followers"}
            onClick={() => onVisibilityChange("followers")}
          >
            Hanya pengikut
          </button>
        </div>
      </fieldset>
    </div>
  );
}

export function Composer({ onPosted, focusSignal = 0 }: { onPosted?: (post: Post) => void; focusSignal?: number }) {
  const [content, setContent] = useState("");
  const [topic, setTopic] = useState("");
  const [feeling, setFeeling] = useState<Feeling | null>(null);
  const [contentWarning, setContentWarning] = useState(false);
  const [visibility, setVisibility] = useState<"public" | "followers">("public");
  const [busy, setBusy] = useState(false);
  // Banner dukungan setelah kirim bila server mendeteksi krisis
  // (POST /api/posts → crisisDetected). Bisa ditutup; tidak memblokir
  // pengiriman. CATATAN: kontak "119 ekstensi 8" perlu dicek ulang
  // sebelum rilis (tugas parent).
  const [showCrisisBanner, setShowCrisisBanner] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const trimmed = content.trim();
    if (!trimmed) {
      toast.error("Tulis dulu ceritamu, ya.");
      return;
    }
    setBusy(true);
    try {
      const r = await api.posts.create({
        content: trimmed,
        topic: topic.trim() === "" ? null : topic.trim(),
        feeling,
        contentWarning,
        visibility,
      });
      setContent("");
      setTopic("");
      setFeeling(null);
      setContentWarning(false);
      setVisibility("public");
      toast.success("Cerita kamu sudah dibagikan. Terima kasih sudah bercerita.");
      if (r.crisisDetected) setShowCrisisBanner(true);
      if (onPosted) onPosted(r.post);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Cerita tidak bisa dibagikan. Coba lagi nanti.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card composer" aria-label="Tulis status baru">
      <form onSubmit={submit}>
        <ComposerFields
          content={content}
          onContentChange={setContent}
          topic={topic}
          onTopicChange={setTopic}
          feeling={feeling}
          onFeelingChange={setFeeling}
          contentWarning={contentWarning}
          onContentWarningChange={setContentWarning}
          visibility={visibility}
          onVisibilityChange={setVisibility}
          focusSignal={focusSignal}
        />
        <div className="composer-actions">
          <span className="muted small">Hanya teks — tanpa foto atau file.</span>
          <button type="submit" className="btn btn-primary" disabled={busy || content.trim().length === 0}>
            {busy ? "Mengirim…" : "Kirim cerita"}
          </button>
        </div>
      </form>
      {showCrisisBanner ? (
        <div className="crisis-banner" role="status">
          <p>
            <strong>Terima kasih sudah berani bercerita.</strong>
          </p>
          <p>
            Kalau yang kamu rasakan terasa berat, kamu tidak sendiri — ada yang bisa mendengarkan dan
            menemanimu.
          </p>
          <p>
            Butuh bantuan sekarang? Layanan <strong>119 ekstensi 8</strong> (Kemenkes).
          </p>
          <button
            type="button"
            className="btn btn-secondary btn-compact"
            onClick={() => setShowCrisisBanner(false)}
          >
            Tutup
          </button>
        </div>
      ) : null}
    </section>
  );
}
