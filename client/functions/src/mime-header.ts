/**
 * RFC 2047 encoding for a mail header value (Subject). A raw UTF-8 subject
 * shows as mojibake in Gmail ("TEST Â· Christmas", "JosÃ©"), so any value
 * with non-ASCII characters is sent as base64 encoded words, at most 75
 * characters each, separated by spaces (decoders join them). ASCII values are unchanged.
 */
export function encodeMimeHeader(value: string): string {
  if (/^[\x20-\x7E]*$/.test(value)) return value;
  const words: string[] = [];
  let chunk = "";
  for (const ch of value) {
    // 45 bytes of text = 60 base64 chars + 12 for "=?UTF-8?B?" and "?=".
    if (Buffer.byteLength(chunk + ch, "utf8") > 45) {
      words.push(chunk);
      chunk = "";
    }
    chunk += ch;
  }
  if (chunk) words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w, "utf8").toString("base64")}?=`).join(" ");
}
