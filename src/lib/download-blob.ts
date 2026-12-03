// 생성된 파일(Blob)을 브라우저에서 바로 다운로드한다 — 서버 왕복 없이 클라이언트에서 만든
// 파일(Word 등)을 저장할 때 공용으로 쓴다.
export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
