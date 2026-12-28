// Just enough of a zip reader for .mxl files (MusicXML, compressed).
const LIMIT = 100e6;
export async function unzip(data: Uint8Array): Promise<Map<string, () => Promise<Uint8Array>>> {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let end = data.length - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('Not a zip file');
  const out = new Map<string, () => Promise<Uint8Array>>();
  let at = v.getUint32(end + 16, true);
  for (let n = v.getUint16(end + 10, true); n > 0; n--) {
    if (v.getUint32(at, true) !== 0x02014b50) throw new Error('Damaged zip file');
    const method = v.getUint16(at + 10, true), size = v.getUint32(at + 20, true), full = v.getUint32(at + 24, true);
    const nameLen = v.getUint16(at + 28, true), head = v.getUint32(at + 42, true);
    const name = new TextDecoder().decode(data.subarray(at + 46, at + 46 + nameLen));
    out.set(name, async () => {
      const a = head + 30 + v.getUint16(head + 26, true) + v.getUint16(head + 28, true), raw = data.subarray(a, a + size);
      if (method === 0) return raw;
      if (method !== 8 || full > LIMIT) throw new Error('Unsupported zip file');
      const body = new Blob([raw as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return new Uint8Array(await new Response(body).arrayBuffer());
    });
    at += 46 + nameLen + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
  }
  return out;
}
