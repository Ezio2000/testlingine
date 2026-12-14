/** 流式读取资源，回调接收 0..1 的进度。没有长度头时可传入估算字节数。 */
export async function fetchBuffer(url: string, onProgress?: (fraction: number) => void, estimate = 0): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`载入 ${url} 失败：HTTP ${res.status}`);
  if (!onProgress) return res.arrayBuffer();
  const total = Number(res.headers.get('content-length')) || estimate;
  if (!res.body || !total) {
    const data = await res.arrayBuffer();
    onProgress(1);
    return data;
  }
  let received = 0;
  const stream = res.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      controller.enqueue(chunk);
      received += chunk.length;
      onProgress(Math.min(1, received / total));
    },
  }));
  const data = await new Response(stream).arrayBuffer();
  if (received < total) onProgress(1);
  return data;
}
