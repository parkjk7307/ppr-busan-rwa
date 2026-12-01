// 내 컴퓨터에 파일을 내려받게 함. 브라우저 안에서만 만들고 서버로는 아무것도 보내지 않는다 (REC-05).
export function downloadBytes(bytes: Uint8Array, fileName: string, type = "application/zip") {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
