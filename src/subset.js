// HarfBuzz で日本語フォントを「使う文字だけ」に小さくする（保存する PDF を軽くするため）
export async function subsetFont(wasmBytes, fontBytes, text) {
  const { instance } = await WebAssembly.instantiate(wasmBytes, {});
  const ex = instance.exports;
  if (ex._initialize) ex._initialize();
  const font = new Uint8Array(fontBytes);
  const ptr = ex.malloc(font.byteLength);
  new Uint8Array(ex.memory.buffer).set(font, ptr);
  const blob = ex.hb_blob_create(ptr, font.byteLength, 1, 0, 0);
  const face = ex.hb_face_create(blob, 0);
  ex.hb_blob_destroy(blob);
  const input = ex.hb_subset_input_create_or_fail();
  const uset = ex.hb_subset_input_unicode_set(input);
  for (const ch of new Set(Array.from(text + ' '))) ex.hb_set_add(uset, ch.codePointAt(0));
  const sub = ex.hb_subset_or_fail(face, input);
  ex.hb_subset_input_destroy(input);
  if (!sub) {
    ex.hb_face_destroy(face);
    ex.free(ptr);
    throw new Error('フォントの準備に失敗しました');
  }
  const rb = ex.hb_face_reference_blob(sub);
  const dp = ex.hb_blob_get_data(rb, 0);
  const n = ex.hb_blob_get_length(rb);
  const out = new Uint8Array(ex.memory.buffer).slice(dp, dp + n);
  ex.hb_blob_destroy(rb);
  ex.hb_face_destroy(sub);
  ex.hb_face_destroy(face);
  ex.free(ptr);
  return out;
}
