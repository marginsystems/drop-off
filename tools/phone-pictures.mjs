// Makes the pictures a phone gets, in public/phone. Run: node tools/phone-pictures.mjs (needs ffmpeg and basisu)
// They stay packed on the graphics card: 0.5 to 1 byte per pixel, where the originals take 5.3 with their mips.
// The animals' models are repacked with theirs. Then run tools/phone-reef.mjs, which makes the meshes.
import {execFileSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {zstdCompressSync, constants} from 'node:zlib';
import {decompress} from 'fzstd';

const temp = mkdtempSync(join(tmpdir(), 'drop-off-'));
const run = (tool, args) => execFileSync(tool, args, {maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe']});

// photo: colour. data: roughness and hollows. light: baked light. normal: directions, which need the finer format.
const formats = {
  photo: ['-etc1s', '-quality', '80', '-effort', '6', '-srgb', '-mip_srgb'],
  data: ['-etc1s', '-quality', '88', '-effort', '6', '-linear', '-mip_linear'],
  light: ['-etc1s', '-quality', '92', '-effort', '6', '-linear', '-mip_linear', '-mip_clamp'],
  normal: ['-uastc', '-uastc_level', '2', '-uastc_rdo_l', '1', '-ktx2_zstandard_level', '19', '-normal_map', '-mip_linear', '-mip_renorm'],
};

/** Width, height, format and, for a picture stored upside down for WebGL, whether to turn it. */
const loose = {
  'reef/samoa': [2048, 1536, 'photo', true],
  'reef/flynn': [2048, 1536, 'photo', true],
  'reef/flores': [1536, 1152, 'photo', true],
  'reef/garden': [1536, 1024, 'photo', true],
  'reef/table': [1296, 972, 'photo', true],
  'reef/redsea': [1236, 804, 'photo', true],
  'reef/soft': [1024, 768, 'photo', true],
  'reef/weathered-planks': [1024, 1024, 'photo', true],
  'reef/pinnace': [1536, 1024, 'photo', false],
  'reef/pinnace-normal': [1152, 768, 'normal', false],
  'reef/chromis': [600, 376, 'photo', true],
  'reef/anthias': [248, 188, 'photo', true],
  'textures/coast_sand_01_diffuse': [1024, 1024, 'photo', true],
  'textures/coast_sand_01_nor_gl': [1024, 1024, 'normal', true],
  'textures/rock_pitted_mossy_diffuse': [1024, 1024, 'photo', true],
  'textures/rock_pitted_mossy_nor_gl': [1024, 1024, 'normal', true],
  'textures/rock_pitted_mossy_arm': [1024, 1024, 'data', true],
  'textures/lm_reef_terrain': [1024, 1024, 'light', false],
  'textures/lm_reef_props': [1024, 1024, 'light', false],
};
/** Longest side of a picture inside a model. The hull and the coats of the animals come close to the lens. */
const inside = (name, format) =>
  /hull/.test(name) ? (format === 'data' ? 512 : 1024)
  : /coat|Mobula/.test(name) ? (format === 'photo' ? 1024 : 512)
  : format === 'photo' ? 512 : 256;

let count = 0;
function encode(source, width, height, format, turn) {
  const png = join(temp, ++count + '.png'), out = join(temp, count + '.ktx2');
  run('ffmpeg', ['-v', 'error', '-y', '-i', source, '-vf',
    `scale=${width}:${height}:flags=lanczos${turn ? ',vflip' : ''}`, '-frames:v', '1', png]);
  run('basisu', ['-ktx2', ...formats[format], '-mipmap', '-output_file', out, png]);
  return readFileSync(out);
}

function look(source) {
  const [width, height] = String(run('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', source])).trim().split(',').map(Number);
  const pixels = run('ffmpeg', ['-v', 'error', '-i', source, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-']);
  const low = [255, 255, 255, 255], high = [0, 0, 0, 0];
  for (let i = 0; i < pixels.length; i++) {
    low[i & 3] = Math.min(low[i & 3], pixels[i]);
    high[i & 3] = Math.max(high[i & 3], pixels[i]);
  }
  return {width, height, plain: low.every((v, c) => high[c] - v < 7)};
}

/** The same model with small pictures, or only its pictures, one by one. */
function repack(file, single) {
  const data = decompress(readFileSync(file));
  let read = 4 + new DataView(data.buffer, data.byteOffset).getUint32(0, true);
  const [, rows] = JSON.parse(new TextDecoder().decode(data.subarray(4, read)));
  // Where each row lands in the unpacked model, and its packed bytes.
  const pieces = [];
  let at = 0;
  for (const row of rows) {
    const size = typeof row === 'number' ? row : row[0] * row[1] * (row[3] ? 4 : row[2]);
    const packed = typeof row === 'number' ? row : row[0] * row[1] * row[2];
    pieces.push({row, at, size, bytes: data.subarray(read, read + packed)});
    at += size;
    read += packed;
  }
  const head = Buffer.from(pieces[0].bytes), jsonSize = head.readUInt32LE(12), start = 28 + jsonSize;
  const model = JSON.parse(head.toString('utf8', 20, 20 + jsonSize));
  const pictures = new Map((model.images ?? []).map((image, i) => [image.bufferView, i]));
  const out = [];
  let size = 0;
  const add = (row, bytes, length) => { out.push([row, bytes]); size += length; };
  for (const [i, view] of model.bufferViews.entries()) {
    if (pictures.has(i)) continue;
    const from = start + (view.byteOffset ?? 0), own = pieces.filter(p => p.at >= from && p.at < from + view.byteLength);
    const length = own.reduce((sum, p) => sum + p.size, 0);
    if (own[0]?.at !== from || length < view.byteLength || length > view.byteLength + 3) throw Error('Unexpected layout in ' + file);
    view.byteOffset = size;
    for (const p of own) add(p.row, p.bytes, p.size);
    if (size % 4) add(4 - size % 4, Buffer.alloc(4 - size % 4), 4 - size % 4);
  }
  for (const [viewIndex, i] of pictures) {
    const view = model.bufferViews[viewIndex], image = model.images[i], from = start + (view.byteOffset ?? 0);
    const slice = Buffer.concat(pieces.filter(p => p.at + p.size > from && p.at < from + view.byteLength)
      .map(p => p.bytes.subarray(Math.max(0, from - p.at), Math.min(p.size, from + view.byteLength - p.at))));
    if (slice.length !== view.byteLength) throw Error('Picture ' + i + ' of ' + file + ' is not stored plainly');
    const source = join(temp, 'inside' + ++count);
    writeFileSync(source, slice);
    const uses = [];
    for (const m of model.materials) {
      const is = t => t && textureImage(model, t.index) === i;
      if (is(m.normalTexture)) uses.push([m.name, 'normal']);
      if (is(m.pbrMetallicRoughness?.metallicRoughnessTexture) || is(m.occlusionTexture)) uses.push([m.name, 'data']);
      if (is(m.pbrMetallicRoughness?.baseColorTexture) || is(m.emissiveTexture)) uses.push([m.name, 'photo']);
    }
    const [name, format] = uses[0] ?? ['', 'photo'];
    const {width, height, plain} = look(source);
    const scale = plain ? 8 / Math.max(width, height) : Math.min(1, inside(name + (image.name ?? ''), format) / Math.max(width, height));
    const w = Math.max(4, Math.round(width * scale / 4) * 4), h = Math.max(4, Math.round(height * scale / 4) * 4);
    const bytes = encode(source, w, h, format, false);
    console.log(`  ${name || '?'}: ${image.name ?? viewIndex} ${width}x${height} to ${w}x${h} ${format}${plain ? ', one colour' : ''}, ${Math.round(bytes.length / 1000)} KB`);
    if (single) {
      single(i, bytes);
      continue;
    }
    view.byteOffset = size;
    view.byteLength = bytes.length;
    image.mimeType = 'image/ktx2';
    add(bytes.length, bytes, bytes.length);
    if (size % 4) add(4 - size % 4, Buffer.alloc(4 - size % 4), 4 - size % 4);
  }
  if (single) return;
  if (pictures.size) {
    for (const t of model.textures) {
      const source = t.source ?? t.extensions?.EXT_texture_webp?.source;
      delete t.source;
      t.extensions = {KHR_texture_basisu: {source}};
    }
    for (const list of ['extensionsUsed', 'extensionsRequired'])
      model[list] = [...new Set([...(model[list] ?? []).filter(n => n !== 'EXT_texture_webp'), 'KHR_texture_basisu'])];
  }
  model.buffers[0].byteLength = size;
  let json = Buffer.from(JSON.stringify(model));
  json = Buffer.concat([json, Buffer.alloc((4 - json.length % 4) % 4, 32)]);
  const total = 28 + json.length + size, header = Buffer.alloc(20), chunk = Buffer.alloc(8);
  header.write('glTF');
  [2, total, json.length].forEach((v, k) => header.writeUInt32LE(v, 4 + 4 * k));
  header.write('JSON', 16);
  chunk.writeUInt32LE(size, 0);
  chunk.write('BIN\0', 4);
  const plan = Buffer.from(JSON.stringify([total, [28 + json.length, ...out.map(([row]) => row)]]));
  const length = Buffer.alloc(4);
  length.writeUInt32LE(plan.length);
  return zstdCompressSync(Buffer.concat([length, plan, header, json, chunk, ...out.map(([, bytes]) => bytes)]),
    {params: {[constants.ZSTD_c_compressionLevel]: 19}});
}
function textureImage(model, index) {
  const t = model.textures[index];
  return t.source ?? t.extensions?.EXT_texture_webp?.source;
}

function save(name, bytes) {
  const path = join('public/phone', name);
  mkdirSync(dirname(path), {recursive: true});
  writeFileSync(path, bytes);
  console.log(name, Math.round(bytes.length / 1000) + ' KB');
}
const only = process.argv[2];
for (const [name, [w, h, format, turn]] of Object.entries(loose)) {
  if (only && !name.includes(only)) continue;
  const source = ['.webp', '.jpg'].map(ext => 'public/' + name + ext).find(p => statSync(p, {throwIfNoEntry: false}));
  save(name + '.ktx2', encode(source, w, h, format, turn));
}
for (const file of readdirSync('public/models')) {
  if (only && !file.includes(only)) continue;
  if (file === 'reef_world.bin') repack('public/models/' + file, (i, bytes) => save(`reef_world/${i}.ktx2`, bytes));
  else save('models/' + file, repack('public/models/' + file));
}
