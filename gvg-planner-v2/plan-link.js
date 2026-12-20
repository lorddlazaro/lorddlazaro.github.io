// Portable links contain compressed guild-plan data, not secrets or account IDs.
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.GVG_LINK = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';
  const MAX_BYTES = 1024 * 1024, MAX_URL = 12000;
  const encode64 = bytes => {
    let text = '';
    for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };
  async function encode(data, base) {
    if (typeof CompressionStream === 'undefined') throw new Error('This browser does not support compressed plan links.');
    const bytes = new TextEncoder().encode(JSON.stringify(data));
    if (bytes.length > MAX_BYTES) throw new Error('This plan is too large for a share link.');
    const compressed = await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer();
    const url = new URL(base); url.search = ''; url.hash = 'plan=' + encode64(new Uint8Array(compressed));
    if (url.href.length > MAX_URL) throw new Error('This plan is too large for a reliable link. Ask a Grand Elder for a file export or make the plan smaller.');
    return url.href;
  }
  async function decode(fragment) {
    if (typeof DecompressionStream === 'undefined') throw new Error('This browser does not support compressed plan links.');
    const match = /^#plan=([A-Za-z0-9_-]+)$/.exec(fragment);
    if (!match || fragment.length > MAX_URL) throw new Error('Invalid or oversized plan link.');
    const b64 = match[1].replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(b64 + '='.repeat((4 - b64.length % 4) % 4));
    const bytes = Uint8Array.from(binary, ch => ch.charCodeAt(0));
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
    const chunks = []; let total = 0;
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      total += value.length;
      if (total > MAX_BYTES) { await reader.cancel(); throw new Error('This plan link expands beyond the size limit.'); }
      chunks.push(value);
    }
    const all = new Uint8Array(total); let offset = 0;
    for (const chunk of chunks) { all.set(chunk, offset); offset += chunk.length; }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(all));
  }
  return { encode, decode };
});
