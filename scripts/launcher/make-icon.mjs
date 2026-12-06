import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function makePng(size, drawPixel) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = drawPixel(x, y, size);
      const p = rowStart + 1 + x * 4;
      raw[p] = r;
      raw[p + 1] = g;
      raw[p + 2] = b;
      raw[p + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// Draw a dark obsidian badge with gold rim & glowing crimson soulstone diamond
function drawD4Icon(x, y, size) {
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const dx = Math.abs(x - cx) / (size / 2);
  const dy = Math.abs(y - cy) / (size / 2);

  // Rounded square mask
  const corner = Math.max(0, dx - 0.72) ** 2 + Math.max(0, dy - 0.72) ** 2;
  if (dx > 0.96 || dy > 0.96 || corner > 0.24 ** 2) {
    return [0, 0, 0, 0];
  }

  // Outer gold border
  const borderCorner = Math.max(0, dx - 0.68) ** 2 + Math.max(0, dy - 0.68) ** 2;
  if (dx > 0.87 || dy > 0.87 || borderCorner > 0.19 ** 2) {
    return [212, 165, 72, 255];
  }

  // Crimson soulstone diamond in the center (tall vertical crystal)
  const crystal = dx * 1.45 + dy * 0.95;
  if (crystal < 0.62) {
    const glow = Math.max(0, 1 - crystal / 0.62);
    const facet = x < cx ? 1.08 : 0.88;
    const r = Math.min(255, Math.round((155 + glow * 100) * facet));
    const g = Math.min(255, Math.round((18 + glow * 55) * facet));
    const b = Math.min(255, Math.round((24 + glow * 32) * facet));
    return [r, g, b, 255];
  }
  if (crystal < 0.69) {
    return [235, 190, 95, 255];
  }

  // Subtle dark radial obsidian background
  const dist = Math.sqrt(dx * dx + dy * dy);
  const bgR = Math.round(30 - dist * 14);
  const bgG = Math.round(14 - dist * 6);
  const bgB = Math.round(18 - dist * 6);
  return [Math.max(10, bgR), Math.max(8, bgG), Math.max(10, bgB), 255];
}

const png = makePng(64, drawD4Icon);
const icoHeader = Buffer.alloc(6);
icoHeader.writeUInt16LE(0, 0); // reserved
icoHeader.writeUInt16LE(1, 2); // icon type
icoHeader.writeUInt16LE(1, 4); // image count

const entry = Buffer.alloc(16);
entry[0] = 64; // width
entry[1] = 64; // height
entry[2] = 0;
entry[3] = 0;
entry.writeUInt16LE(1, 4); // planes
entry.writeUInt16LE(32, 6); // bpp
entry.writeUInt32LE(png.length, 8);
entry.writeUInt32LE(22, 12); // offset

const outPath = path.resolve("scripts/launcher/d4-mcp.ico");
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, Buffer.concat([icoHeader, entry, png]));
console.log("Generated icon:", outPath);
