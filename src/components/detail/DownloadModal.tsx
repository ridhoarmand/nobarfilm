'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { X, Download as DownloadIcon, HardDriveDownload } from 'lucide-react';
import toast from 'react-hot-toast';
import { useMovieBoxSources } from '@/hooks/useMovieBox';
import { captionFileLang, sortCaptions } from '@/lib/captions';
import { formatBytes, isOfflineSupported, saveOffline } from '@/lib/offline';

interface DownloadModalProps {
  isOpen: boolean;
  onClose: () => void;
  subjectId: string;
  title: string;
  poster?: string;
  subjectType?: number;
  releaseDate?: string;
  seasonNumber?: number;
  episodeNumber?: number;
}

function triggerDownload(href: string, filename: string) {
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export function DownloadModal({ isOpen, onClose, subjectId, title, poster, subjectType, releaseDate, seasonNumber, episodeNumber }: DownloadModalProps) {
  const [selectedQuality, setSelectedQuality] = useState(0);
  // -1 = tanpa subtitle; null = belum dipilih (pakai pilihan otomatis).
  const [selectedSubtitle, setSelectedSubtitle] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [offlineSupported] = useState(isOfflineSupported);

  const { data: sourcesData, isLoading } = useMovieBoxSources(subjectId, seasonNumber || 0, episodeNumber || 0, { enabled: isOpen });

  const downloads = useMemo(() => [...(sourcesData?.downloads || [])].sort((a, b) => b.resolution - a.resolution), [sourcesData?.downloads]);
  // Urutan sama dengan player: Indonesia, English, lalu bahasa lain. Indonesia/English otomatis terpilih.
  const captions = useMemo(() => sortCaptions(sourcesData?.captions || []), [sourcesData?.captions]);
  const subtitleIndex = selectedSubtitle ?? (captions.length > 0 ? 0 : -1);
  const caption = subtitleIndex >= 0 ? captions[subtitleIndex] : undefined;
  const source = downloads[selectedQuality];
  const isSeries = subjectType === 2;

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, busy, onClose]);

  if (!isOpen) return null;

  // Nama dasar sama untuk video dan subtitle, agar VLC / MX Player memasang subtitle otomatis.
  const cleanTitle = title.replace(/[<>:"/\\|?*]/g, '');
  const year = releaseDate ? new Date(releaseDate).getFullYear() : '';
  const baseName = isSeries && seasonNumber !== undefined && episodeNumber !== undefined
    ? `${cleanTitle} - S${String(seasonNumber).padStart(2, '0')}E${String(episodeNumber).padStart(2, '0')} - ${source?.resolution ?? 720}p`
    : `${year ? `${cleanTitle} (${year})` : cleanTitle} - ${source?.resolution ?? 720}p`;
  const videoName = `${baseName}.mp4`;
  const subtitleName = caption ? `${baseName}.${captionFileLang(caption)}.srt` : null;
  const size = Number(source?.size) || 0;

  const handleDownloadFiles = () => {
    if (!source) return;
    // Subtitle dulu (kecil), lalu video.
    if (caption && subtitleName) {
      triggerDownload(`/api/subtitle?url=${encodeURIComponent(caption.url)}&format=srt&filename=${encodeURIComponent(subtitleName)}`, subtitleName);
    }
    const referer = `https://lok-lok.cc/spa/videoPlayPage/movies/${subjectId}`;
    triggerDownload(`/api/proxy/video?url=${encodeURIComponent(source.url)}&filename=${encodeURIComponent(videoName)}&referer=${encodeURIComponent(referer)}`, videoName);
    toast.success(caption ? 'Video dan subtitle mulai diunduh.' : 'Video mulai diunduh.');
    onClose();
  };

  const handleSaveOffline = async () => {
    if (!source) return;
    setBusy(true);
    try {
      const result = await saveOffline({
        subjectId,
        season: seasonNumber || 0,
        episode: episodeNumber || 0,
        isSeries,
        title: isSeries ? `${title} · S${seasonNumber} E${episodeNumber}` : title,
        poster,
        resolution: source.resolution,
        size,
        caption: caption ? { url: caption.url, label: caption.lanName || caption.lan } : undefined,
      });
      toast.success((t) => (
        <span>
          {result === 'updated' ? 'Sudah tersimpan offline, subtitle diperbarui.' : 'Menyimpan offline…'} <Link href="/unduhan" className="font-semibold underline" onClick={() => toast.dismiss(t.id)}>Lihat Unduhan</Link>
        </span>
      ));
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menyimpan offline.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="download-modal-title">
      <div className="relative w-full max-w-md rounded-xl border border-zinc-700 bg-zinc-900 p-6">
        <button type="button" onClick={onClose} disabled={busy} aria-label="Tutup" className="absolute right-3 top-3 flex size-11 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-white disabled:opacity-50">
          <X className="size-5" aria-hidden="true" />
        </button>

        <h2 id="download-modal-title" className="pr-10 text-xl font-bold text-white">Unduh</h2>
        <p className="mb-5 text-sm text-zinc-400">
          {title}{isSeries && seasonNumber !== undefined ? ` · S${seasonNumber} E${episodeNumber}` : ''}
        </p>

        {isLoading ? (
          <p role="status" className="py-8 text-center text-zinc-400">Memuat pilihan unduhan…</p>
        ) : downloads.length === 0 ? (
          <p className="py-8 text-center text-zinc-400">Belum ada file yang bisa diunduh untuk judul ini.</p>
        ) : (
          <div className="space-y-4">
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-zinc-300">Kualitas</span>
              <select
                value={selectedQuality}
                onChange={(e) => setSelectedQuality(Number(e.target.value))}
                disabled={busy}
                className="min-h-11 w-full rounded-lg border border-zinc-700 bg-zinc-800 px-3 text-white"
              >
                {downloads.map((d, i) => (
                  <option key={d.id || i} value={i}>
                    {d.resolution}p{Number(d.size) > 0 ? ` · ${formatBytes(Number(d.size))}` : ''}
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-zinc-300">Subtitle</span>
              <select
                value={subtitleIndex}
                onChange={(e) => setSelectedSubtitle(Number(e.target.value))}
                disabled={busy}
                className="min-h-11 w-full rounded-lg border border-zinc-700 bg-zinc-800 px-3 text-white"
              >
                <option value={-1}>Tanpa subtitle</option>
                {captions.map((c, i) => (
                  <option key={c.id || i} value={i}>{c.lanName || c.lan}</option>
                ))}
              </select>
            </label>

            <div className="space-y-2 pt-2">
              {offlineSupported && (
                <button
                  type="button"
                  onClick={() => void handleSaveOffline()}
                  disabled={busy}
                  className="flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-red-600 px-4 font-semibold text-white hover:bg-red-700 disabled:opacity-60"
                >
                  <HardDriveDownload className="size-5" aria-hidden="true" />
                  {busy ? 'Menyiapkan…' : 'Simpan offline'}
                </button>
              )}
              <button
                type="button"
                onClick={handleDownloadFiles}
                disabled={busy}
                className={`flex min-h-12 w-full items-center justify-center gap-2 rounded-lg px-4 font-semibold text-white disabled:opacity-60 ${offlineSupported ? 'bg-zinc-700 hover:bg-zinc-600' : 'bg-red-600 hover:bg-red-700'}`}
              >
                <DownloadIcon className="size-5" aria-hidden="true" />
                Unduh file{caption ? ' + subtitle' : ''}
              </button>
            </div>

            <ul className="space-y-1.5 rounded-lg bg-zinc-800/60 p-3 text-xs leading-relaxed text-zinc-400">
              {offlineSupported && <li><strong className="text-zinc-200">Simpan offline:</strong> tonton di menu Unduhan tanpa internet, lengkap dengan subtitle. Biarkan tab terbuka sampai selesai; bila terputus bisa dilanjutkan.</li>}
              <li><strong className="text-zinc-200">Unduh file:</strong> video dan subtitle bernama sama ({subtitleName ?? videoName}), sehingga VLC / MX Player memasang subtitle otomatis.</li>
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
