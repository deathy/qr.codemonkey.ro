// Trigger a client-side file download from in-memory text. Used to hand the OS
// a .vcf / .ics so it can import a contact / calendar event — no server.
export function downloadText(filename: string, mime: string, text: string): void {
  downloadBlob(filename, new Blob([text], { type: mime }));
}

// Trigger a client-side file download of a Blob (e.g. a rendered barcode image).
export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
