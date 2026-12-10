// Resize StyleLift's transparent ribbon/code mark for the Chrome extension.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { deflateSync, inflateSync } from "node:zlib";

function crc32(buf) {
  let c = ~0;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const name = Buffer.from(type, "ascii"), body = Buffer.concat([name, data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function decodePng(buf) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (!buf.subarray(0, 8).equals(signature)) throw new Error("Brand mark is not a PNG.");
  let width, height, bitDepth, colorType, interlace;
  const data = [];
  for (let at = 8; at < buf.length;) {
    const n = buf.readUInt32BE(at), type = buf.toString("ascii", at + 4, at + 8), part = buf.subarray(at + 8, at + 8 + n);
    if (type === "IHDR") {
      width = part.readUInt32BE(0); height = part.readUInt32BE(4);
      bitDepth = part[8]; colorType = part[9]; interlace = part[12];
    } else if (type === "IDAT") data.push(part);
    else if (type === "IEND") break;
    at += n + 12;
  }
  if (bitDepth !== 8 || colorType !== 6 || interlace !== 0) throw new Error("Brand mark must be a non-interlaced RGBA PNG.");
  const packed = inflateSync(Buffer.concat(data)), stride = width * 4, pixels = Buffer.alloc(stride * height);
  const paeth = (a, b, c) => { const p = a + b - c, x = Math.abs(p - a), y = Math.abs(p - b), z = Math.abs(p - c); return x <= y && x <= z ? a : y <= z ? b : c; };
  for (let y = 0; y < height; y++) {
    const filter = packed[y * (stride + 1)], row = y * stride, prev = row - stride, src = y * (stride + 1) + 1;
    for (let x = 0; x < stride; x++) {
      const left = x >= 4 ? pixels[row + x - 4] : 0, above = y ? pixels[prev + x] : 0, upperLeft = y && x >= 4 ? pixels[prev + x - 4] : 0;
      const predictor = filter === 0 ? 0 : filter === 1 ? left : filter === 2 ? above : filter === 3 ? Math.floor((left + above) / 2) : filter === 4 ? paeth(left, above, upperLeft) : null;
      if (predictor === null) throw new Error("Unknown PNG row filter.");
      pixels[row + x] = (packed[src + x] + predictor) & 255;
    }
  }
  return { width, height, pixels };
}
function resize(source, size) {
  const { width, height, pixels } = source, out = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const sx = (x + 0.5) * width / size - 0.5, sy = (y + 0.5) * height / size - 0.5;
    const x0 = Math.max(0, Math.min(width - 1, Math.floor(sx))), y0 = Math.max(0, Math.min(height - 1, Math.floor(sy)));
    const x1 = Math.min(width - 1, x0 + 1), y1 = Math.min(height - 1, y0 + 1), fx = Math.max(0, sx - Math.floor(sx)), fy = Math.max(0, sy - Math.floor(sy));
    const samples = [[x0,y0,(1-fx)*(1-fy)],[x1,y0,fx*(1-fy)],[x0,y1,(1-fx)*fy],[x1,y1,fx*fy]];
    let alpha = 0, channels = [0, 0, 0];
    for (const [px, py, weight] of samples) {
      const i = (py * width + px) * 4, a = pixels[i + 3] / 255 * weight;
      alpha += a;
      for (let c = 0; c < 3; c++) channels[c] += pixels[i + c] * a;
    }
    const i = (y * size + x) * 4;
    out[i + 3] = Math.round(alpha * 255);
    for (let c = 0; c < 3; c++) out[i + c] = alpha ? Math.round(channels[c] / alpha) : 0;
  }
  return out;
}
function encodePng(size, pixels) {
  const stride = size * 4, rows = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) pixels.copy(rows, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header), chunk("IDAT", deflateSync(rows, { level: 9 })), chunk("IEND", Buffer.alloc(0)),
  ]);
}

const source = decodePng(readFileSync("web/site/assets/mark.png"));
for (const size of [16, 48, 128]) {
  const out = `public/icons/icon-${size}.png`;
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, encodePng(size, resize(source, size)));
  console.log("wrote", out);
}
