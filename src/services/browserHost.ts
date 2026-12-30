// Standalone browser implementation of the small subset of Flow host functions used in VoxelLab.
// This is not a Flow SDK implementation; it never sends data to Flow and provides no cloud gallery.
export type StorageValue = unknown;

type DownloadRequest = { base64: string; mimeType: string; filename: string };
const allowed = new Set(['application/json', 'text/csv', 'text/markdown', 'image/png']);
const prefix = 'wedotiny.voxellab:';
export async function download({ base64, mimeType, filename }: DownloadRequest): Promise<{ isSuccess: true }> {
  if (!allowed.has(mimeType)) throw new Error('Unsupported file type');
  if (!filename || /[\\/\u0000-\u001f]/.test(filename)) throw new Error('Invalid filename');
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  const objectUrl = URL.createObjectURL(new Blob([bytes], { type: mimeType }));
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  try {
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
  }
  // Request dispatched; browsers do not confirm completion of a downloaded file to this script.
  return { isSuccess: true };
}

export const browserHost = {
  storage: {
    async getItem(key: string): Promise<unknown> {
      const raw = localStorage.getItem(prefix + key);
      return raw === null ? null : JSON.parse(raw);
    },
    async setItem(key: string, value: StorageValue): Promise<void> {
      localStorage.setItem(prefix + key, JSON.stringify(value));
    },
  },
  download,
};
