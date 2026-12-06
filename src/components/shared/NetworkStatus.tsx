'use client';
import { useEffect } from 'react';
import toast from 'react-hot-toast';
import { useOfflineStore } from '@/lib/offline';

export function NetworkStatus() {
  useEffect(() => {
    const handleOnline = () => {
      toast.success('Kembali online');
    };

    const handleOffline = () => {
      // Halaman lain butuh internet; unduhan offline tetap bisa ditonton.
      const hasDownloads = useOfflineStore.getState().items.some((i) => i.status === 'done');
      toast.error(hasDownloads
        // eslint-disable-next-line @next/next/no-html-link-for-pages -- offline: muat penuh dari cache service worker
        ? (t) => <span>Koneksi internet terputus. <a href="/unduhan" className="font-semibold underline" onClick={() => toast.dismiss(t.id)}>Tonton Unduhan</a></span>
        : 'Koneksi internet terputus');
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return null;
}
