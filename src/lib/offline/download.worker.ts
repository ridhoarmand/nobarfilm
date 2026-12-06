// Unduh video ke OPFS per potongan (Range), ditulis langsung ke disk lewat SyncAccessHandle:
// tidak ditampung di memori, dan bisa dilanjutkan dari ukuran file yang sudah ada.
type SyncHandle = {
  getSize(): number;
  write(buffer: Uint8Array, options: { at: number }): number;
  truncate(size: number): void;
  flush(): void;
  close(): void;
};

export type WorkerRequest = { type: 'start'; key: string; url: string } | { type: 'cancel' };
export type WorkerEvent =
  | { type: 'progress'; key: string; bytes: number; total: number }
  | { type: 'done'; key: string; bytes: number; total: number }
  | { type: 'paused'; key: string; bytes: number }
  | { type: 'error'; key: string; bytes: number; message: string };

const CHUNK = 8 * 1024 * 1024;
const post = (event: WorkerEvent) => (self as unknown as Worker).postMessage(event);
let controller: AbortController | null = null;

self.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  const msg = e.data;
  if (msg.type === 'cancel') {
    controller?.abort();
    return;
  }
  const { key, url } = msg;
  const ctrl = new AbortController();
  controller = ctrl;
  let handle: SyncHandle | null = null;
  let pos = 0;
  try {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('offline', { create: true });
    const file = await dir.getFileHandle(`${key}.mp4`, { create: true });
    handle = await (file as unknown as { createSyncAccessHandle(): Promise<SyncHandle> }).createSyncAccessHandle();
    pos = handle.getSize();
    let total = Infinity;
    let lastPost = 0;
    while (pos < total) {
      const res = await fetch(url, { headers: { Range: `bytes=${pos}-${pos + CHUNK - 1}` }, signal: ctrl.signal });
      if (res.status === 206) {
        const size = Number(res.headers.get('content-range')?.split('/')[1]);
        if (!Number.isFinite(size) || size <= 0) throw new Error('Ukuran file tidak diketahui.');
        total = size;
      } else if (res.status === 200 && pos === 0) {
        // Server mengabaikan Range: ambil utuh sekali jalan.
        total = Number(res.headers.get('content-length')) || Infinity;
      } else if (res.status === 416 && pos > 0) {
        total = pos; // sudah lengkap
        break;
      } else {
        throw new Error(`Server membalas ${res.status}.`);
      }
      if (!res.body) throw new Error('Respons kosong.');
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        handle.write(value, { at: pos });
        pos += value.byteLength;
        const now = Date.now();
        if (now - lastPost > 500) {
          lastPost = now;
          post({ type: 'progress', key, bytes: pos, total: Number.isFinite(total) ? total : 0 });
        }
      }
      handle.flush();
      if (!Number.isFinite(total)) total = pos; // jalur 200 tanpa content-length
    }
    handle.truncate(total);
    handle.flush();
    post({ type: 'done', key, bytes: total, total });
  } catch (err) {
    if (ctrl.signal.aborted) post({ type: 'paused', key, bytes: pos });
    else post({ type: 'error', key, bytes: pos, message: err instanceof Error ? err.message : 'Unduhan gagal.' });
  } finally {
    handle?.close();
    if (controller === ctrl) controller = null;
  }
};
