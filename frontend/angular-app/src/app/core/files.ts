import { desktopBridge } from './desktop';

/**
 * Gives the person a real file built from data the app already holds. In the desktop app this
 * opens a native Save dialog; in a browser it is an ordinary download.
 */
export function saveBlob(filename: string, blob: Blob): void {
  const bridge = desktopBridge();
  if (bridge) {
    void blob.arrayBuffer().then((bytes) => bridge.saveFile(filename, bytes));
    return;
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function saveText(filename: string, text: string, type = 'text/plain'): void {
  saveBlob(filename, new Blob([text], { type }));
}
