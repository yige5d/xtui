// download.js — 下载 Dial UI Firmware（带进度）并触发另存为 update.bin。
// CDN 允许跨域（access-control-allow-origin: *），Content-Length 可读，用流式读取报进度。

export async function fetchFirmwareBlob(url, { onProgress, signal } = {}) {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);

  const total = Number(res.headers.get('content-length')) || 0;
  const chunks = [];
  let loaded = 0;

  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.length;
      onProgress?.(total ? Math.min(1, loaded / total) : null, loaded, total);
    }
  } else {
    const buf = await res.arrayBuffer();
    loaded = buf.byteLength;
    chunks.push(new Uint8Array(buf));
    onProgress?.(1, loaded, loaded);
  }

  return { blob: new Blob(chunks, { type: 'application/octet-stream' }), size: loaded };
}

/** 触发浏览器另存为；文件名固定 update.bin */
export function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
