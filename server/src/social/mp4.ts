// The size, length and kinds of sound and picture in an MP4 or MOV, read from its
// own index. Videos that arrive without a browser have nobody else to measure them.

import fs from 'node:fs';

export interface VideoFacts { width: number | null; height: number | null; duration: number | null; /** four letters, such as avc1 */ video: string | null; audio: string | null; /** it ends before it says it should */ cut: boolean }

export function probe(path: string): VideoFacts {
  const out: VideoFacts = { width: null, height: null, duration: null, video: null, audio: null, cut: false }, fd = fs.openSync(path, 'r');
  let steps = 0;
  const read = (at: number, n: number) => { const b = Buffer.alloc(n); return fs.readSync(fd, b, 0, n, at) === n ? b : null; };
  function each(from: number, to: number, go: (type: string, start: number, end: number) => void) {
    for (let at = from; at + 8 <= to && ++steps < 20_000;) {
      const h = read(at, 8);
      if (!h) return;
      let size = h.readUInt32BE(0), head = 8;
      if (size === 1) { const big = read(at + 8, 8); if (!big) return; size = Number(big.readBigUInt64BE(0)); head = 16; } else if (size === 0) size = to - at;
      if (size < head || at + size > to) { out.cut = true; return; }
      go(h.toString('latin1', 4, 8), at + head, at + size);
      at += size;
    }
  }
  try {
    each(0, fs.fstatSync(fd).size, (type, start, end) => {
      if (type !== 'moov') return;
      each(start, end, (t, s, e) => {
        if (t === 'mvhd') {
          const long = read(s, 1)?.[0] === 1, b = read(s, long ? 32 : 20);
          if (b) { const scale = b.readUInt32BE(long ? 20 : 12), n = long ? Number(b.readBigUInt64BE(24)) : b.readUInt32BE(16), sec = n / scale; if (scale && n && sec < 100_000) out.duration = Math.round(sec * 1000) / 1000; }
        }
        if (t !== 'trak') return;
        let kind = '', codec = '', w = 0, h = 0;
        each(s, e, (t2, s2, e2) => {
          if (t2 === 'tkhd') {
            const at = read(s2, 1)?.[0] === 1 ? 52 : 40, b = read(s2, at + 44);
            if (b) { w = Math.round(b.readUInt32BE(at + 36) / 65536); h = Math.round(b.readUInt32BE(at + 40) / 65536); if (!b.readInt32BE(at) && !b.readInt32BE(at + 16)) [w, h] = [h, w]; } // filmed on its side
          }
          if (t2 === 'mdia') each(s2, e2, (t3, s3, e3) => {
            if (t3 === 'hdlr') kind = read(s3 + 8, 4)?.toString('latin1') || '';
            if (t3 === 'minf') each(s3, e3, (t4, s4, e4) => { if (t4 === 'stbl') each(s4, e4, (t5, s5) => { if (t5 === 'stsd') codec = read(s5 + 12, 4)?.toString('latin1') || ''; }); });
          });
        });
        if (kind === 'vide' && !out.video) { out.video = codec; if (w > 0 && h > 0 && w < 30_000 && h < 30_000) { out.width = w; out.height = h; } }
        if (kind === 'soun' && !out.audio) out.audio = codec;
      });
    });
  } catch { /* whatever was found before the trouble still counts */ } finally { fs.closeSync(fd); }
  return out;
}
