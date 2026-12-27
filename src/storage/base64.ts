type Native = Uint8Array & { toBase64?: () => string };

/** Bytes as text. Android passes text to the app's own code far faster than lists of numbers. */
export function toBase64(bytes: Uint8Array): string {
  const native = bytes as Native;
  if (native.toBase64) return native.toBase64();
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(text);
}
