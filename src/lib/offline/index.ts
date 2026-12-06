'use client';

import toast from 'react-hot-toast';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { fetchJson } from '@/lib/fetcher';
import type { SourcesResponse } from '@/types/api';
import type { WorkerEvent, WorkerRequest } from './download.worker';

export type OfflineStatus = 'queued' | 'downloading' | 'paused' | 'done' | 'error';

export interface OfflineItem {
  key: string;
  subjectId: string;
  season: number;
  episode: number;
  isSeries: boolean;
  title: string;
  poster?: string;
  resolution: number;
  bytes: number;
  total: number;
  status: OfflineStatus;
  error?: string;
  subtitleLabel?: string;
  lastTime?: number;
  createdAt: number;
}

interface OfflineState {
  items: OfflineItem[];
  upsert: (item: OfflineItem) => void;
  patch: (key: string, changes: Partial<OfflineItem>) => void;
  drop: (key: string) => void;
}

export const useOfflineStore = create<OfflineState>()(
  persist(
    (set) => ({
      items: [],
      upsert: (item) => set((s) => ({ items: [item, ...s.items.filter((i) => i.key !== item.key)] })),
      patch: (key, changes) => set((s) => ({ items: s.items.map((i) => (i.key === key ? { ...i, ...changes } : i)) })),
      drop: (key) => set((s) => ({ items: s.items.filter((i) => i.key !== key) })),
    }),
    {
      name: 'nobarfilm_offline',
      // Tab ditutup saat mengunduh: tandai jeda agar bisa dilanjutkan.
      onRehydrateStorage: () => (state) => {
        state?.items.forEach((i) => {
          if (i.status === 'downloading' || i.status === 'queued') state.patch(i.key, { status: 'paused' });
        });
      },
    },
  ),
);

const CACHE = 'nobarfilm-offline';
const PROXY_REFERER = 'https://lok-lok.cc/';

export const offlineKey = (subjectId: string, season: number, episode: number) =>
  season > 0 || episode > 0 ? `${subjectId}_s${season}_e${episode}` : subjectId;

export function isOfflineSupported(): boolean {
  return typeof window !== 'undefined' && typeof Worker !== 'undefined' && !!navigator.storage?.getDirectory;
}

let worker: Worker | null = null;
let activeKey: string | null = null;

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./download.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e: MessageEvent<WorkerEvent>) => {
    const msg = e.data;
    const { patch } = useOfflineStore.getState();
    if (msg.type === 'progress') {
      patch(msg.key, { bytes: msg.bytes, total: msg.total || undefined });
      return;
    }
    activeKey = null;
    if (msg.type === 'done') {
      patch(msg.key, { status: 'done', bytes: msg.bytes, total: msg.total, error: undefined });
      const item = useOfflineStore.getState().items.find((i) => i.key === msg.key);
      toast.success(`${item?.title ?? 'Video'} tersimpan offline.`);
      void cacheOfflineShell();
    } else if (msg.type === 'paused') {
      // Item yang dihapus saat mengunduh sudah tidak ada di store.
      if (useOfflineStore.getState().items.some((i) => i.key === msg.key)) patch(msg.key, { status: 'paused', bytes: msg.bytes });
      else void removeFiles(msg.key);
    } else {
      patch(msg.key, { status: 'error', bytes: msg.bytes, error: msg.message });
    }
    void pump();
  };
  return worker;
}

/** Link sumber kedaluwarsa, jadi diminta ulang setiap kali mulai/lanjut. */
async function freshVideoUrl(item: OfflineItem): Promise<string> {
  const params = new URLSearchParams();
  if (item.isSeries) {
    params.set('season', String(item.season));
    params.set('episode', String(item.episode));
  }
  const data = await fetchJson<SourcesResponse>(`/api/moviebox/sources/${item.subjectId}?${params}`);
  const downloads = [...(data.downloads || [])].sort((a, b) => b.resolution - a.resolution);
  const source = downloads.find((d) => d.resolution === item.resolution) ?? downloads.find((d) => d.resolution <= item.resolution) ?? downloads.at(-1);
  if (!source) throw new Error('Sumber video tidak tersedia.');
  return `/api/proxy/video?url=${encodeURIComponent(source.url)}&referer=${encodeURIComponent(PROXY_REFERER)}`;
}

async function pump(): Promise<void> {
  if (activeKey) return;
  const next = useOfflineStore.getState().items.findLast((i) => i.status === 'queued');
  if (!next) return;
  activeKey = next.key;
  const { patch } = useOfflineStore.getState();
  patch(next.key, { status: 'downloading', error: undefined });
  try {
    const url = await freshVideoUrl(next);
    // Dijeda/dihapus selagi menunggu link.
    if (useOfflineStore.getState().items.find((i) => i.key === next.key)?.status !== 'downloading') {
      activeKey = null;
      return void pump();
    }
    getWorker().postMessage({ type: 'start', key: next.key, url } satisfies WorkerRequest);
  } catch (err) {
    activeKey = null;
    patch(next.key, { status: 'error', error: err instanceof Error ? err.message : 'Unduhan gagal.' });
    void pump();
  }
}

export interface SaveOfflineInput {
  subjectId: string;
  season: number;
  episode: number;
  isSeries: boolean;
  title: string;
  poster?: string;
  resolution: number;
  size: number;
  caption?: { url: string; label: string };
}

async function saveSubtitle(key: string, caption: SaveOfflineInput['caption']) {
  const cache = await caches.open(CACHE);
  if (!caption) {
    await cache.delete(`/offline/${key}.vtt`);
    return;
  }
  const res = await fetch(`/api/subtitle?url=${encodeURIComponent(caption.url)}&format=vtt`);
  if (!res.ok) throw new Error('Subtitle tidak dapat diambil.');
  await cache.put(`/offline/${key}.vtt`, new Response(await res.text(), { headers: { 'Content-Type': 'text/vtt' } }));
}

/** 'updated' = video sudah tersimpan, hanya subtitle yang diganti. */
export async function saveOffline(input: SaveOfflineInput): Promise<'queued' | 'updated'> {
  const key = offlineKey(input.subjectId, input.season, input.episode);
  const existing = useOfflineStore.getState().items.find((i) => i.key === key);
  if (existing?.status === 'done') {
    await saveSubtitle(key, input.caption);
    useOfflineStore.getState().patch(key, { subtitleLabel: input.caption?.label });
    return 'updated';
  }
  if (existing && existing.resolution !== input.resolution) await removeFiles(key);

  const estimate = await navigator.storage.estimate?.().catch(() => null);
  if (estimate?.quota && input.size > 0 && estimate.quota - (estimate.usage ?? 0) < input.size) {
    throw new Error('Ruang penyimpanan browser tidak cukup untuk video ini.');
  }
  // Minta agar browser tidak menghapus unduhan saat ruang menipis.
  void navigator.storage.persist?.();

  await saveSubtitle(key, input.caption);

  useOfflineStore.getState().upsert({
    key,
    subjectId: input.subjectId,
    season: input.season,
    episode: input.episode,
    isSeries: input.isSeries,
    title: input.title,
    poster: input.poster,
    resolution: input.resolution,
    bytes: existing && existing.resolution === input.resolution ? existing.bytes : 0,
    total: input.size,
    status: 'queued',
    subtitleLabel: input.caption?.label,
    lastTime: existing?.lastTime,
    createdAt: existing?.createdAt ?? Date.now(),
  });
  void pump();
  return 'queued';
}

export function pauseOffline(key: string) {
  if (activeKey === key) getWorker().postMessage({ type: 'cancel' } satisfies WorkerRequest);
  else useOfflineStore.getState().patch(key, { status: 'paused' });
}

export function resumeOffline(key: string) {
  useOfflineStore.getState().patch(key, { status: 'queued', error: undefined });
  void pump();
}

async function removeFiles(key: string) {
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('offline', { create: true });
  await dir.removeEntry(`${key}.mp4`).catch(() => {});
  await (await caches.open(CACHE)).delete(`/offline/${key}.vtt`);
}

export async function deleteOffline(key: string) {
  useOfflineStore.getState().drop(key);
  // File sedang dipegang worker: dihapus setelah worker melepasnya (event 'paused').
  if (activeKey === key) getWorker().postMessage({ type: 'cancel' } satisfies WorkerRequest);
  else await removeFiles(key);
}

/** URL lokal untuk player. Panggil URL.revokeObjectURL saat selesai. */
export async function getOfflinePlayback(key: string): Promise<{ video: string; subtitle: string | null }> {
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('offline');
  const file = await (await dir.getFileHandle(`${key}.mp4`)).getFile();
  const vtt = await (await caches.open(CACHE)).match(`/offline/${key}.vtt`);
  return {
    video: URL.createObjectURL(file),
    subtitle: vtt ? URL.createObjectURL(await vtt.blob()) : null,
  };
}

/** Simpan halaman Unduhan beserta skrip/CSS-nya agar bisa dibuka tanpa internet. */
export async function cacheOfflineShell(): Promise<void> {
  if (!navigator.onLine || !('caches' in window)) return;
  try {
    const res = await fetch('/unduhan', { cache: 'no-store' });
    if (!res.ok) return;
    const html = await res.clone().text();
    const assets = [...new Set(html.match(/\/_next\/static\/[^"'\\\s)]+/g) ?? [])];
    const cache = await caches.open(CACHE);
    await cache.put('/unduhan', res);
    await Promise.all(assets.map((a) => cache.add(a).catch(() => {})));
  } catch {
    // Opsional: gagal menyimpan cangkang tidak menghalangi unduhan.
  }
}

export function formatBytes(bytes: number): string {
  if (!bytes) return '0 MB';
  return bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(2)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`;
}
