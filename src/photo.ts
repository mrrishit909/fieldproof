// Every photo is drawn onto a canvas and re-encoded as JPEG in the browser before it is stored or sent.
// The canvas holds pixels only, so Exif (camera, time, location) and XMP never leave the phone.
// The result is capped at 300 KB. The server checks both again and refuses anything else.
export const MAX_BYTES = 300_000;

// The order in which to try (longest edge, JPEG quality) until the result fits.
export function* attempts(longest: number): Generator<{ edge: number; quality: number }> {
  // Never upscale: every step is capped at the photo's own size.
  for (const edge of new Set([1600, 1280, 1024, 800, 640, 480, 320].map((e) => Math.min(e, longest))))
    for (const quality of [0.82, 0.7, 0.55, 0.4]) yield { edge, quality };
}

// Some encoders (Safari's among them) write their own Exif block into canvas output. Nothing in it comes from the
// original photo, but the rule is simple and the server enforces it: no APP1 (Exif, XMP), APP13 (IPTC) or comment segments.
export function stripMetadata(buf: ArrayBuffer): ArrayBuffer {
  const b = new Uint8Array(buf);
  if (b[0] !== 0xff || b[1] !== 0xd8) return buf;
  const keep: Uint8Array[] = [b.subarray(0, 2)];
  let i = 2;
  while (i + 4 <= b.length && b[i] === 0xff && b[i + 1] !== 0xda) {
    const marker = b[i + 1]!, len = ((b[i + 2]! << 8) | b[i + 3]!) + 2;
    if (marker !== 0xe1 && marker !== 0xed && marker !== 0xfe) keep.push(b.subarray(i, i + len));
    i += len;
  }
  keep.push(b.subarray(i));
  const out = new Uint8Array(keep.reduce((n, k) => n + k.length, 0));
  let at = 0;
  for (const k of keep) { out.set(k, at); at += k.length; }
  return out.buffer;
}

export async function compressPhoto(source: Blob): Promise<ArrayBuffer> {
  const url = URL.createObjectURL(source);
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => { throw new Error("That file is not an image this phone can read. Choose a photo."); });
    const w = img.naturalWidth || 1280, h = img.naturalHeight || 960, longest = Math.max(w, h);
    const canvas = document.createElement("canvas");
    for (const a of attempts(longest)) {
      const k = a.edge / longest;
      canvas.width = Math.max(1, Math.round(w * k)); canvas.height = Math.max(1, Math.round(h * k));
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", a.quality));
      if (blob && blob.size <= MAX_BYTES) return stripMetadata(await blob.arrayBuffer());
    }
    throw new Error("This photo could not be made small enough to send. Try again closer to the subject.");
  } finally { URL.revokeObjectURL(url); }
}

export async function frameFromVideo(video: HTMLVideoElement): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = video.videoWidth; canvas.height = video.videoHeight;
  canvas.getContext("2d")!.drawImage(video, 0, 0);
  return new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("The camera gave no picture. Try again."))), "image/jpeg", 0.92));
}
