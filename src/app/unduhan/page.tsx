'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { HardDriveDownload, Pause, Play, RotateCw, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { Navbar } from '@/components/layout/Navbar';
import { MoviePlayer } from '@/components/player/MoviePlayer';
import {
  cacheOfflineShell, deleteOffline, formatBytes, getOfflinePlayback, pauseOffline, resumeOffline,
  useOfflineStore, type OfflineItem,
} from '@/lib/offline';

const STATUS_TEXT: Record<OfflineItem['status'], string> = {
  queued: 'Menunggu antrean',
  downloading: 'Mengunduh',
  paused: 'Dijeda',
  done: 'Siap ditonton offline',
  error: 'Gagal',
};

function OfflinePlayer({ item, onClose }: { item: OfflineItem; onClose: () => void }) {
  const [media, setMedia] = useState<{ video: string; subtitle: string | null } | null>(null);
  const lastSaved = useRef(0);
  // Sekali per item: posisi tonton yang disimpan tiap 5 dtk me-render ulang halaman,
  // dan tidak boleh membuat ulang blob URL (video dimuat ulang = putus-putus).
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; });
  const [startAt] = useState(item.lastTime);

  useEffect(() => {
    let urls: { video: string; subtitle: string | null } | null = null;
    getOfflinePlayback(item.key)
      .then((result) => { urls = result; setMedia(result); })
      .catch(() => { toast.error('File unduhan tidak ditemukan. Coba unduh ulang.'); onCloseRef.current(); });
    return () => {
      if (urls) {
        URL.revokeObjectURL(urls.video);
        if (urls.subtitle) URL.revokeObjectURL(urls.subtitle);
      }
    };
  }, [item.key]);

  return (
    <div className="w-full bg-black h-[clamp(300px,56.25vw,540px)] lg:h-[80dvh] max-h-dvh [@media(orientation:landscape)_and_(max-height:500px)]:h-dvh">
      {media && (
        <MoviePlayer
          mediaId={`offline-${item.key}`}
          src={media.video}
          title={item.title}
          poster={item.poster}
          autoPlay
          initialTime={startAt}
          subtitles={media.subtitle ? [{ kind: 'subtitles', label: item.subtitleLabel || 'Subtitle', srcLang: 'id', src: media.subtitle, default: true }] : []}
          activeSubtitleIndex={media.subtitle ? 0 : null}
          onBack={onClose}
          onProgress={(time) => {
            // Simpan posisi tonton tiap ±5 detik.
            if (Math.abs(time - lastSaved.current) < 5) return;
            lastSaved.current = time;
            useOfflineStore.getState().patch(item.key, { lastTime: time });
          }}
        />
      )}
    </div>
  );
}

export default function UnduhanPage() {
  const items = useOfflineStore((s) => s.items);
  // Daftar dibaca dari localStorage: render hanya di klien agar tidak beda dengan HTML server.
  const hydrated = useSyncExternalStore(() => () => {}, () => true, () => false);
  const [playingKey, setPlayingKey] = useState<string | null>(null);
  const [usage, setUsage] = useState<string | null>(null);
  const playing = items.find((i) => i.key === playingKey && i.status === 'done');
  const closePlayer = useCallback(() => setPlayingKey(null), []);

  useEffect(() => {
    void cacheOfflineShell();
  }, []);

  const doneBytes = items.filter((i) => i.status === 'done').reduce((sum, i) => sum + i.total, 0);
  useEffect(() => {
    navigator.storage?.estimate?.().then((e) => {
      if (e.quota) setUsage(`Ruang browser: ${formatBytes(e.usage ?? 0)} terpakai dari ${formatBytes(e.quota)}`);
    });
  }, [doneBytes]);

  // Peringatkan sebelum menutup tab bila unduhan masih berjalan.
  const downloading = items.some((i) => i.status === 'downloading' || i.status === 'queued');
  useEffect(() => {
    if (!downloading) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [downloading]);

  return (
    <>
      {!playing && <Navbar />}
      <main id="main-content" className={`${playing ? '' : 'page-content'} min-h-screen bg-[#141414]`}>
        {playing && <OfflinePlayer key={playing.key} item={playing} onClose={closePlayer} />}
        <div className="content-container py-8 sm:py-10">
          <h1 className="text-2xl font-extrabold tracking-tight text-white sm:text-3xl">Unduhan</h1>
          <p className="mt-1 text-sm text-zinc-400">
            Tonton tanpa internet. Tersimpan di browser perangkat ini.{usage ? ` ${usage}.` : ''}
          </p>

          {!hydrated ? null : items.length === 0 ? (
            <div className="mt-6 flex flex-col items-start gap-4 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 sm:flex-row sm:items-center sm:p-6">
              <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-red-600/10 text-red-400">
                <HardDriveDownload className="size-6" aria-hidden="true" />
              </span>
              <div className="flex-1">
                <h2 className="font-semibold text-white">Belum ada unduhan</h2>
                <p className="mt-1 text-sm leading-relaxed text-zinc-400">
                  Buka halaman detail film atau episode, tekan Unduh, lalu pilih “Simpan offline”.
                </p>
              </div>
              <Link href="/search" className="inline-flex min-h-11 items-center justify-center rounded-lg border border-zinc-700 px-4 text-sm font-semibold text-white hover:bg-zinc-800">
                Cari tayangan
              </Link>
            </div>
          ) : (
            <ul className="mt-6 space-y-3">
              {items.map((item) => {
                const percent = item.total > 0 ? Math.min(100, Math.round((item.bytes / item.total) * 100)) : 0;
                const active = item.status === 'downloading' || item.status === 'queued';
                return (
                  <li key={item.key} data-spatial-item className="flex items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-900/60 p-3 sm:gap-4">
                    <div className="relative aspect-[2/3] w-14 shrink-0 overflow-hidden rounded-md bg-zinc-800 sm:w-16">
                      {item.poster && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={item.poster} alt="" className="size-full object-cover" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <h2 className="truncate font-semibold text-white">{item.title}</h2>
                      <p className="mt-0.5 text-xs text-zinc-400">
                        {item.resolution}p{item.subtitleLabel ? ` · Subtitle ${item.subtitleLabel}` : ''} · {item.status === 'done' ? formatBytes(item.total) : `${formatBytes(item.bytes)}${item.total ? ` / ${formatBytes(item.total)}` : ''}`}
                      </p>
                      <p className={`mt-0.5 text-xs ${item.status === 'error' ? 'text-red-400' : 'text-zinc-300'}`} aria-live="polite">
                        {STATUS_TEXT[item.status]}{item.status === 'downloading' || item.status === 'paused' ? ` · ${percent}%` : ''}{item.error ? ` · ${item.error}` : ''}
                      </p>
                      {item.status !== 'done' && (
                        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-zinc-700" aria-hidden="true">
                          <div className="h-full bg-red-600 transition-[width]" style={{ width: `${percent}%` }} />
                        </div>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {item.status === 'done' ? (
                        <button type="button" onClick={() => { setPlayingKey(item.key); window.scrollTo({ top: 0 }); }} className="flex min-h-11 items-center gap-1.5 rounded-lg bg-red-600 px-3 text-sm font-semibold text-white hover:bg-red-700">
                          <Play className="size-4 fill-current" aria-hidden="true" /> Putar
                        </button>
                      ) : active ? (
                        <button type="button" onClick={() => pauseOffline(item.key)} aria-label={`Jeda ${item.title}`} className="flex size-11 items-center justify-center rounded-lg text-zinc-200 hover:bg-zinc-800">
                          <Pause className="size-5" aria-hidden="true" />
                        </button>
                      ) : (
                        <button type="button" onClick={() => resumeOffline(item.key)} aria-label={`Lanjutkan ${item.title}`} className="flex size-11 items-center justify-center rounded-lg text-zinc-200 hover:bg-zinc-800">
                          <RotateCw className="size-5" aria-hidden="true" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          if (!window.confirm(`Hapus "${item.title}" dari Unduhan?`)) return;
                          if (playingKey === item.key) setPlayingKey(null);
                          void deleteOffline(item.key);
                        }}
                        aria-label={`Hapus ${item.title}`}
                        className="flex size-11 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-white"
                      >
                        <Trash2 className="size-5" aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </main>
    </>
  );
}
