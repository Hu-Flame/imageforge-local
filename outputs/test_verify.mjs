// node test_verify.mjs  ·  在内存中构造、解码并逐字节核对样本，无需安装包。
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';
import './encoders.js';
import './zip.js';
import './c-array.js';

const { encodeBMP, encodeICO, ZipWriter, isReservedName, toArray } = globalThis.IF;

// 与打包器的查表法独立，逐位计算 PNG 和 ZIP 校验值。
function crc(data) {
  let c = 0xffffffff;
  for (const byte of data) {
    c ^= byte;
    for (let i = 0; i < 8; i++) c = (c >>> 1) ^ ((c & 1) ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}
assert.equal(crc(Buffer.from('123456789')), 0xcbf43926);

function pattern(w, h, alpha = false) {
  const data = Buffer.alloc(4 * w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      data.set([17 + x * 9, 31 + y * 7, x + 11 * y, alpha ? (x ^ y) * 13 : 255], 4 * (x + w * y));
    }
  }
  return data;
}

const bmps = new Map(), paddingLengths = new Set();
for (const [w, h] of [[1, 1], [2, 2], [3, 5], [4, 8], [13, 7], [128, 64]]) {
  const pixels = pattern(w, h);
  const bmp = Buffer.from(encodeBMP(w, h, pixels));
  const stride = (w * 3 + 3) & ~3;
  paddingLengths.add(stride - 3 * w);
  assert.equal(bmp.toString('ascii', 0, 2), 'BM');
  assert.equal(bmp.readUInt32LE(2), bmp.length);
  assert.equal(bmp.length, 54 + stride * h);
  assert.equal(bmp.readUInt32LE(6), 0);
  assert.equal(bmp.readUInt32LE(10), 54);
  assert.equal(bmp.readUInt32LE(14), 40);
  assert.equal(bmp.readInt32LE(18), w);
  assert.equal(bmp.readInt32LE(22), h);
  assert.equal(bmp.readUInt16LE(26), 1);
  assert.equal(bmp.readUInt16LE(28), 24);
  assert.equal(bmp.readUInt32LE(30), 0);
  assert.equal(bmp.readUInt32LE(34), stride * h);
  assert.equal(bmp.readUInt32LE(46), 0);
  assert.equal(bmp.readUInt32LE(50), 0);
  for (let y = 0; y < h; y++) {
    const row = 54 + y * stride;
    for (let x = 0; x < w; x++) {
      const src = ((h - 1 - y) * w + x) * 4, dst = row + 3 * x;
      for (let ch = 0; ch < 3; ch++) assert.equal(bmp[dst + ch], pixels[src + 2 - ch]);
    }
    assert.ok(bmp.subarray(row + w * 3, row + stride).every(x => x === 0));
  }
  bmps.set(w + '×' + h, bmp);
}
assert.deepEqual(paddingLengths, new Set([0, 1, 2, 3]));
assert.throws(() => encodeBMP(2, 1, new Uint8Array(4)), /像素/);
assert.throws(() => encodeBMP(0, 1, new Uint8Array()), /尺寸/);
console.log('✓ BMP  ' + [...bmps.keys()].join('、') + '，实长与图像长度、BGR、倒序行、0–3 字节零填充');

// 构造带不同颜色和透明度的 RGBA8 PNG，行过滤器为 0。
function pngChunk(type, payload) {
  const data = Buffer.alloc(12 + payload.length);
  data.writeUInt32BE(payload.length);
  data.write(type, 4);
  payload.copy(data, 8);
  data.writeUInt32BE(crc(data.subarray(4, -4)), data.length - 4);
  return data;
}
function frame(size) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 6], 8);
  const rgba = pattern(size, size, true), stride = size * 4;
  const filtered = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) rgba.copy(filtered, (stride + 1) * y + 1, stride * y, stride * (y + 1));
  const compressed = deflateSync(filtered);
  const png = Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'), pngChunk('IHDR', header),
    pngChunk('IDAT', compressed.subarray(0, 7)), pngChunk('IDAT', compressed.subarray(7)),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
  return { size, rgba, png };
}

// 从 ICO 取回子图后核对每个块的 CRC，合并 IDAT，解压并还原每一行的真实像素。
function decodeTestPNG(png, size) {
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  const idat = [];
  let p = 8;
  while (p < png.length) {
    const length = png.readUInt32BE(p), type = png.toString('ascii', p + 4, p + 8);
    const payload = png.subarray(p + 8, p + 8 + length);
    assert.equal(png.readUInt32BE(p + 8 + length), crc(png.subarray(p + 4, p + 8 + length)));
    if (p === 8) {
      assert.equal(type, 'IHDR');
      assert.equal(payload.readUInt32BE(0), size);
      assert.equal(payload.readUInt32BE(4), size);
      assert.deepEqual([...payload.subarray(8)], [8, 6, 0, 0, 0]);
    } else if (type === 'IDAT') idat.push(payload);
    else {
      assert.equal(type, 'IEND');
      assert.equal(length, 0);
      assert.equal(p + 12, png.length);
    }
    p += length + 12;
  }
  assert.equal(png.toString('ascii', p - 8, p - 4), 'IEND');
  const raw = inflateSync(Buffer.concat(idat)), stride = size * 4;
  assert.equal(raw.length, (stride + 1) * size);
  const out = Buffer.alloc(size * stride);
  for (let y = 0; y < size; y++) {
    const start = (stride + 1) * y;
    assert.equal(raw[start], 0);
    raw.copy(out, y * stride, start + 1, start + 1 + stride);
  }
  return out;
}

function verifyIcon(frames) {
  const ico = Buffer.from(encodeICO(frames));
  assert.deepEqual([...ico.subarray(0, 6)], [0, 0, 1, 0, frames.length, 0]);
  let offset = 6 + 16 * frames.length;
  for (const [index, { size, png, rgba }] of frames.entries()) {
    const p = 6 + 16 * index, mark = size === 256 ? 0 : size;
    assert.deepEqual([...ico.subarray(p, p + 4)], [mark, mark, 0, 0]);
    assert.equal(ico.readUInt16LE(p + 4), 1);
    assert.equal(ico.readUInt16LE(p + 6), 32);
    const length = ico.readUInt32LE(p + 8);
    assert.equal(length, png.length);
    assert.equal(ico.readUInt32LE(p + 12), offset);
    const embedded = ico.subarray(offset, offset + length);
    assert.ok(embedded.equals(png));
    assert.ok(decodeTestPNG(embedded, size).equals(rgba));
    offset += length;
  }
  assert.equal(offset, ico.length);
  return ico;
}
const frames = [16, 32, 48, 64, 128, 256].map(frame);
const trio = verifyIcon([frames[0], frames[1], frames[5]]);
const ico = verifyIcon(frames);
assert.throws(() => encodeICO([]), /尺寸/);
assert.throws(() => encodeICO([{ size: 32, png: frames[0].png }]), /尺寸/);
for (const limit of [8, 33, -1]) {
  assert.throws(() => encodeICO([{ size: 16, png: frames[0].png.subarray(0, limit) }]), /PNG/);
}
console.log('✓ ICO  16/32/256 和全部 6 帧，目录连续、256 写零、逐帧 PNG 解码与像素比对、拒绝截断');

// 只为异常路径替换画布构造器，分别在取得上下文、绘制和编码时模拟故障。
const api = globalThis.IF;
try {
  const source = { width: 32, height: 16 };
  for (const stage of ['context', 'draw', 'encode']) {
    const target = {
      getContext: () => stage === 'context' ? null : {
        drawImage(...args) {
          if (stage === 'draw') throw new Error('绘制故障');
          assert.deepEqual(args, [source, 0, 4, 16, 8]);
        }
      },
      async convertToBlob() { throw new Error('编码故障'); }
    };
    const released = [];
    api.canvas = () => target;
    api.dispose = c => released.push(c);
    await assert.rejects(api.encode(source, { format: 'ico', sizes: [16] }),
      { context: /画布/, draw: /绘制故障/, encode: /编码故障/ }[stage]);
    assert.equal(released.length, 1);
    assert.equal(released[0], target);
  }
} finally {
  delete api.canvas;
  delete api.dispose;
}
console.log('✓ ICO  上下文为空、绘制异常和编码失败都只释放一次临时画布');

function verifyDirectory(zip, files) {
  const end = zip.length - 22;
  assert.equal(zip.readUInt32LE(end), 0x06054b50);
  assert.equal(zip.readUInt32LE(end + 4), 0);
  assert.equal(zip.readUInt16LE(end + 8), files.length);
  assert.equal(zip.readUInt16LE(end + 10), files.length);
  assert.equal(zip.readUInt16LE(end + 20), 0);
  const central = zip.readUInt32LE(end + 16);
  assert.equal(zip.readUInt32LE(end + 12), end - central);
  let filePos = 0, dirPos = central, high = 0;
  for (const [name, contents] of files) {
    const n = Buffer.byteLength(name), sum = crc(contents);
    if (sum >= 0x80000000) high++;
    assert.equal(zip.readUInt32LE(filePos), 0x04034b50);
    assert.equal(zip.readUInt32LE(dirPos), 0x02014b50);
    assert.equal(zip.readUInt32LE(dirPos + 42), filePos);
    for (const base of [filePos, dirPos + 2]) {
      assert.equal(zip.readUInt16LE(base + 4), 20);
      assert.equal(zip.readUInt16LE(base + 6), 0x0800);
      assert.equal(zip.readUInt16LE(base + 8), 0);
      assert.equal(zip.readUInt32LE(base + 14), sum);
      assert.equal(zip.readUInt32LE(base + 18), contents.length);
      assert.equal(zip.readUInt32LE(base + 22), contents.length);
      assert.equal(zip.readUInt16LE(base + 26), n);
      assert.equal(zip.readUInt16LE(base + 28), 0);
    }
    assert.equal(zip.readUInt16LE(dirPos + 32), 0);
    assert.equal(zip.readUInt16LE(dirPos + 34), 0);
    assert.deepEqual(zip.subarray(filePos + 4, filePos + 30), zip.subarray(dirPos + 6, dirPos + 32));
    assert.deepEqual(zip.subarray(filePos + 30, filePos + 30 + n), Buffer.from(name));
    assert.deepEqual(zip.subarray(dirPos + 46, dirPos + 46 + n), Buffer.from(name));
    filePos += 30 + n;
    assert.ok(zip.subarray(filePos, filePos + contents.length).equals(contents), name);
    filePos += contents.length;
    dirPos += 46 + n;
  }
  assert.equal(filePos, central);
  assert.equal(dirPos, end);
  assert.ok(high > 0);
  console.log('✓ ZIP  ' + files.length + ' 项，Store、UTF-8 0x0800、目录与偏移、CRC-32 高位为 1 的样本 ' + high + ' 个');
}

function run(cmd, args, input = '') {
  return spawnSync(cmd, args, { input, encoding: 'utf8', windowsHide: true, timeout: 20000 });
}

// 独立使用本机 Python 标准库，不向磁盘解压任何文件。发现 Python 后任何错误都要让本次测试失败。
function verifyPython(zip, files) {
  let commands = [['python3'], ['python']];
  if (process.platform === 'win32') {
    // 用绝对路径避免 Windows 执行别名抢先匹配，另从 PATH 补回 where 输出中可能乱码的中文路径。
    const dirs = (process.env.PATH || '').split(';').map(s => s.replace(/^"|"$/g, '')).filter(isAbsolute);
    commands = [['python'], ['py', '-3'], ['python3']].flatMap(([cmd, ...args]) => {
      const filename = cmd + '.exe';
      const found = run('where.exe', ['$PATH:' + filename]).stdout || '';
      const paths = new Set([...found.trim().split(/\r?\n/), ...dirs.map(dir => join(dir, filename))]);
      return [...paths].filter(isAbsolute).filter(existsSync).map(exe => [exe, ...args]);
    });
  }
  const script = [
    'import base64, io, json, sys, zipfile, zlib',
    'obj = json.load(sys.stdin)',
    'with zipfile.ZipFile(io.BytesIO(base64.b64decode(obj["zip"]))) as z:',
    '    assert z.testzip() is None',
    '    assert z.namelist() == [name for name, _ in obj["files"]]',
    '    for info, (name, b64) in zip(z.infolist(), obj["files"]):',
    '        expected = base64.b64decode(b64)',
    '        assert info.filename == name and info.flag_bits == 0x0800',
    '        assert info.compress_type == zipfile.ZIP_STORED',
    '        assert info.CRC == zlib.crc32(expected)',
    '        assert info.compress_size == info.file_size == len(expected)',
    '        assert z.read(info) == expected, name',
    'print(sys.version.split()[0])'
  ].join('\n');
  for (const [cmd, ...base] of commands) {
    const args = [...base, '-I', '-B', '-X', 'utf8', '-c'];
    const probe = run(cmd, [...args, 'import sys; sys.exit(sys.version_info < (3, 7))']);
    if (probe.status !== 0) continue;
    const input = JSON.stringify({
      zip: zip.toString('base64'),
      files: files.map(([name, data]) => [name, data.toString('base64')])
    });
    const result = run(cmd, [...args, script], input);
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    console.log('✓ Python ' + result.stdout.trim() + ' zipfile  实际解包逐字节一致，含中文、空格、子目录、空文件和跨块数据');
    return;
  }
  console.warn('跳过 Python zipfile 复核，未找到 Python 3.7+。已执行 Node 独立 ZIP 解析。');
}

const cross = Buffer.alloc(1024 * 1024 + 31);
for (let i = 0; i < cross.length; i++) cross[i] = i ^ (i >> 2) ^ (i >> 16);
const files = [
  ['照片 组/子目录/日落 1.bmp', bmps.get('13×7')],
  ['照片 组/子目录/日落 1 (2).bmp', bmps.get('128×64')],
  ['透明图 🌈.png', frames[4].png], ['图标/三尺寸.ico', trio], ['图标/全尺寸.ico', ico],
  ['numbers.txt', Buffer.from('123456789')], ['空 文件.dat', Buffer.alloc(0)], ['跨块.bin', cross]
];
const writer = new ZipWriter();
for (const bad of ['', '.', '..', '/a', 'C:/a', 'C:foo', '\\\\host\\file', 'a\\b', 'a//b', './x', 'a/',
  'a/./b', '../a', 'a/../b', 'a/..', 'a/...', 'a/x.', 'a/ b', 'a /b', 'a/ ', 'a:b', 'a?b',
  'x\0y', 'x\ny', 'x\ud800.bmp', 'CON .png', 'a/aux.bmp', 'lpt¹/o', 'nul', 'conout$.bin']) {
  await assert.rejects(writer.add(bad, new Blob()), /路径/, JSON.stringify(bad));
}
for (const device of ['nul.txt', 'PRN.bmp', 'CONIN$', 'com³.JPG', 'COM9', 'LPT2.svg']) assert.ok(isReservedName(device));
for (const safe of ['console', 'prompt', 'lpt10.txt', 'normal.nul', '电脑']) assert.ok(!isReservedName(safe));
await assert.rejects(writer.add('中'.repeat(21846), new Blob()), /过长/);
await assert.rejects(writer.add('oversize', { size: 0xffffffff }), /ZIP32/);
const conflict = new ZipWriter();
const pending = conflict.add('相册/É.bmp', new Blob(['a']));
assert.throws(() => conflict.finish(), /等待/);
await assert.rejects(conflict.add('b', new Blob()), /等待/);
await pending;
for (const name of ['相册/É.bmp', '相册/e\u0301.BMP', '相册', '相册/é.bmp/extra']) {
  await assert.rejects(conflict.add(name, new Blob()), /冲突/);
}
for (const [name, contents] of files) await writer.add(name, new Blob([contents]));
const archive = writer.finish();
assert.equal(archive.type, 'application/zip');
const zip = Buffer.from(await archive.arrayBuffer());
verifyDirectory(zip, files);
verifyPython(zip, files);
console.log('✓ ZIP  拒绝绝对路径、穿越、设备名、歧义或重复名称、文件目录冲突、并发写入和容量溢出');

// 只解析初始化器中的十六进制数。分别核对声明长度、实际元素个数和小端 MCU 内存中的字节。
function checkCode({ bytes, code }, bits, w, h, count, name = 'image') {
  const macro = name.toUpperCase(), guard = 'IMAGEFORGE_' + macro + '_H';
  assert.ok(code.startsWith('#ifndef ' + guard + '\n#define ' + guard + '\n#include <stdint.h>\n'));
  assert.ok(code.endsWith('#endif  /* ' + guard + ' */\n'));
  assert.ok(code.includes('#define ' + macro + '_WIDTH ' + w + '\n'));
  assert.ok(code.includes('#define ' + macro + '_HEIGHT ' + h + '\n'));
  const match = code.match(/static const uint(8|16)_t ([a-zA-Z]\w*)\[(\d+)\] = \{([^}]*)\};/);
  assert.ok(match);
  assert.equal(Number(match[1]), bits);
  assert.equal(match[2], name);
  assert.equal(Number(match[3]), count);
  const entries = match[4].trim().replace(/,$/, '').split(/,\s*/);
  assert.equal(entries.length, count);
  const packed = Buffer.alloc(count * bits / 8);
  const format = bits === 8 ? /^0x[\dA-F]{2}$/ : /^0x[\dA-F]{4}$/;
  entries.forEach((token, i) => {
    assert.match(token, format);
    packed.writeUIntLE(Number(token), i * bits / 8, bits / 8);
  });
  assert.ok(packed.equals(Buffer.from(bytes)));
}

const grayscale = gray => Uint8Array.from({ length: gray.length * 4 }, (_, i) => i % 4 === 3 ? 255 : gray[i >> 2]);
function verifyMono(gray, w, h, white, options = {}) {
  const data = grayscale(gray);
  for (const direction of ['horizontal', 'vertical']) {
    for (const invert of [false, true]) {
      const vertical = direction === 'vertical';
      const result = toArray(data, w, h, { direction, invert, ...options });
      const { bytes, pixels } = result;
      const length = vertical ? w * Math.ceil(h / 8) : h * Math.ceil(w / 8);
      assert.equal(bytes.length, length);
      assert.equal(pixels.length, w * h * 4);
      for (let i = 0; i < length; i++) {
        for (let bit = 0; bit < 8; bit++) {
          const x = vertical ? i % w : (i % Math.ceil(w / 8)) * 8 + 7 - bit;
          const y = vertical ? Math.floor(i / w) * 8 + bit : Math.floor(i / Math.ceil(w / 8));
          if (x >= w || y >= h) {
            assert.equal((bytes[i] >> bit) & 1, 0, '末字节中有效像素之外的位须补零');
            continue;
          }
          const index = y * w + x, on = !!white[index] !== invert;
          assert.equal((bytes[i] >> bit) & 1, Number(on), direction + ' 像素 ' + index);
          for (let c = 0; c < 3; c++) assert.equal(pixels[index * 4 + c], on ? 255 : 0);
          assert.equal(pixels[index * 4 + 3], 255);
        }
      }
      checkCode(result, 8, w, h, length);
    }
  }
}
for (const [w, h] of [[1, 1], [7, 9], [9, 11], [13, 13], [16, 8], [100, 50], [128, 64]]) {
  const gray = Array.from({ length: w * h }, (_, i) => (i * 19 + Math.floor(i / w) * 7) % 13 < 7 ? 0 : 255);
  verifyMono(gray, w, h, gray);
}
for (const threshold of [0, 1, 127, 128, 129, 254, 255]) {
  const gray = [0, 1, 126, 127, 128, 129, 253, 254, 255];
  verifyMono(gray, 9, 1, gray.map(v => v >= threshold), { threshold });
}
console.log('✓ 单色  横向/纵向、反色、阈值边界、补零；13×13 均 26 字节，100×50 横 650 / 纵 700 字节');

// 独立参考实现保留整幅图，每次扩散前按坐标检查邻点，与生产代码的两行哨兵实现对照。
function referenceFS(gray, w, h, threshold) {
  const work = [...gray], white = [];
  const neighbors = [[1, 0, 7], [-1, 1, 3], [0, 1, 5], [1, 1, 1]];
  let low = 0, high = 0;
  for (let i = 0; i < w * h; i++) {
    if (work[i] < 0) low++;
    if (work[i] > 255) high++;
    const value = Math.min(255, Math.max(0, work[i]));
    white.push(value >= threshold);
    const error = value - (white[i] ? 255 : 0);
    for (const [dx, dy, weight] of neighbors) {
      const x = i % w + dx, y = Math.floor(i / w) + dy;
      if (x >= 0 && x < w && y < h) work[y * w + x] += error * weight / 16;
    }
  }
  return { white, high, low };
}
const dither = { dither: true };
verifyMono([127, 255, 120], 3, 1, [0, 1, 0], dither); // 上溢钳位后不传播额外正误差
verifyMono([128, 0, 130], 3, 1, [1, 0, 1], dither);   // 下溢钳位后不传播额外负误差
const uniform = grayscale(Array(20).fill(128));
assert.deepEqual([...toArray(uniform, 5, 4, dither).bytes], [0xa8, 0x50, 0xa8, 0x50]);
for (const [w, h, threshold] of [[1, 13, 127], [13, 1, 129], [2, 17, 71], [13, 13, 192], [100, 50, 128]]) {
  let seed = 5104;
  const gray = Array.from({ length: w * h }, () => (seed = Math.imul(seed, 1664525) + 1013904223) >>> 24);
  const ref = referenceFS(gray, w, h, threshold);
  if (w === 100) {
    assert.ok(ref.low > 0 && ref.high > 0);
    assert.equal(ref.white[3536], false); // 参考值 127.99999895，保留累积误差的双精度
  }
  verifyMono(gray, w, h, ref.white, { threshold, dither: true });
}
console.log('✓ Floyd–Steinberg  独立全图参考逐点一致，覆盖双向钳位、首末行列、单行单列与阈值附近像素');

const colors = Uint8Array.of(255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 0);
for (const endian of ['big', 'little']) {
  const result = toArray(colors, 2, 2, { mode: 'rgb565', endian });
  assert.deepEqual([...result.bytes], endian === 'big'
    ? [248, 0, 7, 224, 0, 31, 0, 0]
    : [0, 248, 224, 7, 31, 0, 0, 0]);
  assert.deepEqual([...result.pixels], [...colors.slice(0, 12), 0, 0, 0, 255]);
  checkCode(result, 16, 2, 2, 4);
  for (const [w, h] of [[13, 13], [100, 50], [240, 240]]) {
    const data = pattern(w, h, true);
    const image = toArray(data, w, h, { mode: 'rgb565', endian });
    const packed = Buffer.from(image.bytes);
    assert.equal(packed.length, 2 * w * h);
    for (let i = 0; i < data.length; i += 4) {
      const channel = c => Math.round(data[i + c] * data[i + 3] / 255);
      const ref = ((channel(0) & 248) << 8) | ((channel(1) & 252) << 3) | (channel(2) >> 3);
      assert.equal(endian === 'big' ? packed.readUInt16BE(i / 2) : packed.readUInt16LE(i / 2), ref);
    }
    checkCode(image, 16, w, h, w * h);
  }
}
console.log('✓ RGB565  大小端、透明合成，240×240 为 57600 个 uint16_t、115200 字节，数组实值与二进制一致');

const headers = [];
for (const [input, name] of [['中文', 'image'], ['13px', 'img_13px'], ['int', 'img_int'], ['main', 'img_main'],
  ['uint8_t', 'img_uint8_t'], ['PTRDIFF_MAX', 'img_PTRDIFF_MAX'], ['WCHAR_MIN', 'img_WCHAR_MIN']]) {
  const result = toArray(colors, 2, 2, { name: input });
  checkCode(result, 8, 2, 2, 2, name);
  headers.push(result.code);
}
headers.push(toArray(pattern(240, 240), 240, 240, { mode: 'rgb565', name: 'icon_color' }).code);
headers.push(toArray(pattern(100, 50), 100, 50, { direction: 'vertical', name: 'icon_mono' }).code);
const source = headers.join('\n') + headers.join('\n') +
  '_Static_assert(sizeof(icon_color) == 115200, "RGB565");\n' +
  '_Static_assert(sizeof(icon_mono) == 700, "vertical");\n';
const compiler = ['gcc', 'clang'].find(cmd => run(cmd, ['--version']).status === 0);
if (compiler) {
  const result = run(compiler, ['-std=c11', '-pedantic-errors', '-fsyntax-only', '-x', 'c', '-'], source);
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  console.log('✓ ' + compiler + '  C11 头文件重复引入、关键字/保留名及 sizeof 静态断言');
} else {
  console.warn('跳过 C11 语法编译，未找到 GCC 或 Clang。已执行 Node 数组语法、元素个数和字节核对。');
}
console.log('ImageForge Local 已执行的自检全部通过。');

// 增量自检。动态加载，以免影响上方异常路径测试用到的画布替身。
console.log('继续检查 PDF、SVG 与 AVIF。');
await import('./pdf.js');
await import('./pipeline.js');
{
  const { PdfWriter, svgDimensions, isSupportedFile, isAVIF } = globalThis.IF;

  // 八张 RGB JPEG 由 Pillow 12.0 编码并重新解码核过尺寸，测试时只需 Node zlib。
  // JPEG 的 COM 段含二进制、零字节和 endstream 字样，解析器必须按长度分隔流。
  const samples = [
    [19, 7, 331, 'eNr7f+P/AwYBLzdPNwZGRgYGRiBk+P+PQc0zNzE91S2/KD1V4TnD4YYP85dM50rNSykuKUpNzAWx8pOy/t9mcGZgYWYGIRZmFlYWFlY2LnY2IODl5OLg4ucVEODn5ecTFJYQERQSF+LjF5URFZeUlJaWFhCRlZeVkpeQkpYCGcLIwsrKxsrGw87OIyXILyhFMvh/gEGQg4GdQZiZUYmBSZCRWZDx/xEGUbCXUAA7UFhEAF2UASgqxsiIrpqNA6RaEFP1LQYeZkagPcyCDPYMsxvmZzcw1P+/CQCaXjUJ'],
    [7, 19, 330, 'eNr7f+P/AwYBLzdPNwZGRgYGRiBk+P+PQc0zNzE91S2/KD1V4TnD4YYP85dM50rNSykuKUpNzAWx8pOy/t9mcGZgYWYGIRZmFlYWFlY2LnY2IODl5OLg4ucVEODn5ecTFJYQERQSF+LjF5URFZeUlJaWFhCRlZeVkpeQkpYCGcLIwsrKxsrGw87OIyXILyhFMvh/gEGQg0GYgZ2ZUYmBSZCRWZDx/xEGUbCXUAAbUFhEAF2UASgqxsiIrpqVHaRaEFP1LQYeZkagPcyCDPYM7Yy2ExqY/98EAF/uM7o='],
    [11, 11, 328, 'eNr7f+P/AwYBLzdPNwZGRgYGRiBk+P+PQc0zNzE91S2/KD1V4TnD4YYP85dM50rNSykuKUpNzAWx8pOy/t9mcGZgYWYGIRZmFlYWFlY2LnY2IODl5OLg4ucVEODn5ecTFJYQERQSF+LjF5URFZeUlJaWFhCRlZeVkpeQkpYCGcLIwsrKxsrGw87OIyXILyhFMvh/gEGQg4GbgZuZUYmBSZCRWZDx/xEGUbCXUAA7UFhEAF2UAaSYEV0xOwdIsSCm4lsMPMyMQGuYBRnsGaY3rGd4//8mAAVeNJU='],
    [1, 2, 325, 'eNr7f+P/AwYBLzdPNwZGRgYGRiBk+P+PQc0zNzE91S2/KD1V4TnD4YYP85dM50rNSykuKUpNzAWx8pOy/t9mcGZgYWYGIRZmFlYWFlY2LnY2IODl5OLg4ucVEODn5ecTFJYQERQSF+LjF5URFZeUlJaWFhCRlZeVkpeQkpYCGcLIwsrKxsrGw87OIyXILyhFMvh/gEGQg4GJgZGZUYmBSZCRWZDx/xEGUbCXUAAHUFhEAF2UASTKiFVUEFP0FgMPMyPQFmZBBnuG/Q3s/28CAGZyMwM='],
    [16384, 256, 24903, 'eNrtz01Kw0AYxvF3nHwZkiZTE9smlooLr6EgBOotKoaCEAvVA3gEN+LSjQcp6CH82Lhz6wkcE3fWlbj9/2YWw8PD+zL2yb5JelxNK1FKRLVH7KfsT5vZvK4Wy3m9+y4PVx9397dhfX56cbmsZ033Wpyc2Vc5Ekfr7jracR3H9ULfa8WbYRAmcZomcdIzW8PM9Af9XpLv5IPRqCzLNBtPxsVkWJRFN0Q5ruu5XuT7UWESU/yZXYkJlByKVnuyYZQ2yj5K/v2lH4I2ztL1VNp0W6n1tut1bfO7/SKRVu0ebeRArlfNjQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgH9S9vkLfM40XQ=='],
    [256, 16384, 24902, 'eNrtz09Kw0AUx/E3ziSpIWkyNaFtYqm48BoWhEC9RcVQEGqhegBPoUs3rjyCK0EP4Z+NO7eewDFx55+NuP1+3iyGx495b9yDe5F0v5pWopSIakrcu+xMF7N5XS1X83rrVe7O3i6vLsL6+PDkdFXPFu1teXDknmVPjNbtMdp4xnh+GPiNeD3shEmcpkmcdO3GILO9fq+b5Jt5fzgsyzLNRuNRMR4UZdE+oozn+Z4fBUFU2MQWf+ZuxXYmze5abcuaVdoqdy/555e+CJp2ln7vShtWv4ftz/CTRFo1Y7SVXbmR8+uJAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAf3KPH63jND0='],
    [14400, 3, 1677, 'eNr7f+P/AwYBLzdPNwZGRgYGRiBk+P+PQc0zNzE91S2/KD1V4TnD4YYP85dM50rNSykuKUpNzAWx8pOy/t9mcGZgYWYGIRZmFlYWFlY2LnY2IODl5OLg4ucVEODn5ecTFJYQERQSF+LjF5URFZeUlJaWFhCRlZeVkpeQkpYCGcLIwsrKxsrGw87OIyXILyhFMvh/gEGQg4HZwoGZUYmBSZCRWZDx/xEGUbCXUAAHUFhEAF2UASgqxsiIrpqVHaRaEFP1LQYeZkagPcyCDPYMOxlSXzkwjIJRMApGwSggG/y/CQBw7jSN'],
    [1, 16384, 1862, 'eNr7f+P/AwYBLzdPNwZGRgYGRiBk+P+PQc0zNzE91S2/KD1V4TnD4YYP85dM50rNSykuKUpNzAWx8pOy/t9mcGZgYWYGIRZmFlYWFlY2LnY2IODl5OLg4ucVEODn5ecTFJYQERQSF+LjF5URFZeUlJaWFhCRlZeVkpeQkpYCGcLIwsrKxsrGw87OIyXILyhFMvh/gEGQwwHofGZGJQYmQUZmQcb/RxhEwV5CARxAYREBdFEGkGJGDMVsIMWCmIpvMfAwMwKtYRZksGeY7BCo0cAwCkbBKBgFo2DkAcb/NwGMxzPQ']
  ].map(([width, height, length, compressed]) => {
    const jpeg = inflateSync(Buffer.from(compressed, 'base64'));
    assert.equal(jpeg.length, length);
    assert.equal(jpeg.readUInt16BE(0), 0xffd8);
    assert.equal(jpeg.readUInt16BE(length - 2), 0xffd9);
    return { width, height, jpeg };
  });

  // 从文件尾按字节逆向定位 xref。只把 PDF 的结构、字典和页面绘制命令解成文本。
  function readObjects(bytes, pageCount) {
    const data = Buffer.from(bytes);
    const header = Buffer.from('255044462d312e340a25e2e3cfd30a', 'hex');
    assert.ok(data.subarray(0, header.length).equals(header));
    assert.ok(data.subarray(-5).equals(Buffer.from('%%EOF')));
    const start = data.lastIndexOf('\nstartxref\n');
    const tail = data.toString('latin1', start).match(/^\nstartxref\n(\d+)\n%%EOF$/);
    assert.ok(tail);
    const xref = Number(tail[1]), count = 3 * pageCount + 3;
    assert.ok(xref > header.length && xref < start);
    const prefix = 'xref\n0 ' + count + '\n';
    assert.equal(data.toString('latin1', xref, xref + prefix.length), prefix);
    const base = xref + prefix.length;
    assert.equal(data.toString('latin1', base, base + 20), '0000000000 65535 f \n');
    const offsets = [0];
    for (let id = 1; id < count; id++) {
      const p = base + id * 20;
      const entry = data.toString('latin1', p, p + 20);
      assert.match(entry, /^\d{10} 00000 n \n$/);
      const offset = Number(entry.slice(0, 10));
      assert.ok(offset > offsets[id - 1] && offset < xref);
      offsets.push(offset);
    }
    assert.equal(offsets[1], header.length);
    offsets.push(xref);
    const trailer = data.toString('latin1', base + count * 20, start);
    assert.match(trailer, /^trailer\n<< \/Size \d+ \/Root \d+ 0 R >>$/);
    assert.equal(Number(trailer.match(/\/Size (\d+)/)[1]), count);
    const root = Number(trailer.match(/\/Root (\d+) 0 R/)[1]);
    const objects = new Map();
    for (let id = 1; id < count; id++) {
      const raw = data.subarray(offsets[id], offsets[id + 1]);
      const tag = id + ' 0 obj\n';
      assert.equal(raw.toString('latin1', 0, tag.length), tag);
      const marker = raw.indexOf('\nstream\n');
      const dictEnd = marker < 0 ? raw.length - 8 : marker;
      const dict = raw.toString('latin1', tag.length, dictEnd);
      assert.match(dict, /^<< .* >>$/);
      let stream;
      if (marker >= 0) {
        const length = Number(dict.match(/\/Length (\d+)\b/)[1]);
        const first = marker + 8;
        assert.ok(first + length <= raw.length);
        stream = raw.subarray(first, first + length);
        assert.equal(raw.toString('latin1', first + length), '\nendstream\nendobj\n');
      } else assert.equal(raw.toString('latin1', dictEnd), '\nendobj\n');
      objects.set(id, { dict, stream });
    }
    return { root, objects };
  }

  function verifyPlacement(box, commands, sample, layout, marginMM) {
    const [left, bottom, w, h] = box;
    assert.equal(left, 0);
    assert.equal(bottom, 0);
    assert.match(commands, /^q\n[\d.]+ 0 0 [\d.]+ [\d.]+ [\d.]+ cm\n\/Im0 Do\nQ$/);
    const [dw, , , dh, x, y] = commands.split('\n')[1].split(' ').map(Number);
    const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.000003,
      'PDF 坐标 ' + actual + ' 超出目标 ' + expected + ' 的精度容差');
    const { width, height } = sample;
    assert.ok(dw > 0 && dh > 0 && x >= 0 && y >= 0);
    near(x, w - x - dw);
    near(y, h - y - dh);
    if (layout === 'auto') {
      const factor = Math.max(1, width / 14400, height / 14400);
      near(dw, width / factor);
      near(dh, height / factor);
      near(w, Math.max(3, width / factor));
      near(h, Math.max(3, height / factor));
      assert.ok(w >= 3 && w <= 14400 && h >= 3 && h <= 14400);
    } else {
      // 独立换回毫米，核对四边、满幅的一边和长宽比。
      const mm = value => value / 72 * 25.4;
      near(mm(w), layout === 'portrait' ? 210 : 297);
      near(mm(h), layout === 'portrait' ? 297 : 210);
      for (const gap of [x, y, w - x - dw, h - y - dh]) assert.ok(mm(gap) >= marginMM - 0.000003);
      near(mm(Math.min(x, y)), marginMM);
      near(dw / width, dh / height);
    }
  }

  function verifyPages(bytes, input, layout, marginMM) {
    const { root, objects } = readObjects(bytes, input.length);
    const take = id => {
      const item = objects.get(id);
      assert.ok(item, '无效或重复的 PDF 对象引用 ' + id);
      objects.delete(id);
      return item;
    };
    const catalog = take(root);
    assert.match(catalog.dict, /\/Type \/Catalog\b/);
    const parent = Number(catalog.dict.match(/\/Pages (\d+) 0 R/)[1]);
    const pages = take(parent);
    assert.match(pages.dict, /\/Type \/Pages\b/);
    assert.equal(Number(pages.dict.match(/\/Count (\d+)/)[1]), input.length);
    const kids = pages.dict.match(/\/Kids \[([^\]]+)\]/)[1];
    const ids = [...kids.matchAll(/(\d+) 0 R/g)].map(m => Number(m[1]));
    assert.equal(ids.length, input.length);
    assert.equal(ids.map(id => id + ' 0 R').join(' '), kids);
    for (const [i, id] of ids.entries()) {
      const page = take(id);
      assert.match(page.dict, /\/Type \/Page\b/);
      assert.equal(Number(page.dict.match(/\/Parent (\d+) 0 R/)[1]), parent);
      const box = page.dict.match(/\/MediaBox \[([^\]]+)\]/)[1].split(' ').map(Number);
      assert.equal(box.length, 4);
      const image = take(Number(page.dict.match(/\/XObject << \/Im0 (\d+) 0 R/)[1]));
      const content = take(Number(page.dict.match(/\/Contents (\d+) 0 R/)[1]));
      assert.match(image.dict, /\/Type \/XObject \/Subtype \/Image\b/);
      assert.match(image.dict, /\/ColorSpace \/DeviceRGB \/BitsPerComponent 8 \/Filter \/DCTDecode\b/);
      assert.equal(Number(image.dict.match(/\/Width (\d+)/)[1]), input[i].width);
      assert.equal(Number(image.dict.match(/\/Height (\d+)/)[1]), input[i].height);
      assert.ok(image.stream.equals(input[i].jpeg), 'JPEG 第 ' + (i + 1) + ' 页发生变化');
      verifyPlacement(box, content.stream.toString('latin1'), input[i], layout, marginMM);
    }
    assert.equal(objects.size, 0);
  }

  async function verifyPDF(input, layout, margin, mm) {
    const writer = new PdfWriter({ layout, margin });
    for (const image of input) {
      const bytes = new Uint8Array(image.jpeg);
      writer.add(bytes, image.width, image.height);
      bytes.fill(0); // 调用方可在 add 后复用自己的缓冲区
    }
    const bytes = writer.finish();
    assert.ok(bytes instanceof Uint8Array);
    verifyPages(bytes, input, layout, mm);
    writer.finish = () => assert.fail('blob 不应依赖整份 PDF 的连续内存');
    const blob = writer.blob();
    assert.equal(blob.type, 'application/pdf');
    assert.equal(blob.size, bytes.byteLength);
    assert.ok(Buffer.from(await blob.arrayBuffer()).equals(bytes));
  }
  for (const [margin, mm] of [['none', 0], ['narrow', 10], ['normal', 20]]) {
    for (const layout of ['portrait', 'landscape']) await verifyPDF(samples.slice(0, 3), layout, margin, mm);
  }
  await verifyPDF(samples, 'auto', 'normal', 20);
  await verifyPDF(samples.slice(0, 1), 'auto', 'none', 0);
  const empty = new PdfWriter();
  assert.throws(() => empty.finish(), /至少/);
  assert.throws(() => empty.blob(), /至少/);
  assert.throws(() => new PdfWriter({ layout: 'unknown' }), /方向/);
  assert.throws(() => new PdfWriter({ margin: 'unknown' }), /边距/);
  assert.throws(() => empty.add(samples[0].jpeg, 7, 19), /JPEG/);
  assert.throws(() => empty.add(samples[0].jpeg.subarray(0, -2), 19, 7), /JPEG/);
  assert.throws(() => empty.add(Uint8Array.of(255, 216, 255, 217), 1, 1), /JPEG/);
  assert.throws(() => empty.finish(), /至少/);
  console.log('✓ PDF  8 份文档共 27 页，字节级 xref、全部对象、原样 JPEG、页序、流长度、A4 六种组合及 3–14400 pt 边界');

  for (let scale = 1; scale <= 4; scale++) {
    for (const viewBox of ['-25 7 240 60', '9, -14, 240,60']) {
      const expected = { width: 240 * scale, height: 60 * scale };
      assert.deepEqual(svgDimensions({ viewBox }, scale), expected);
      assert.deepEqual(svgDimensions({ width: '100%', height: '100%', viewBox }, scale), expected);
      assert.deepEqual(svgDimensions({ width: '80px', viewBox }, scale), { width: 80 * scale, height: 20 * scale });
      assert.deepEqual(svgDimensions({ height: '45', viewBox }, scale), { width: 180 * scale, height: 45 * scale });
    }
  }
  assert.deepEqual(svgDimensions({}), { width: 300, height: 150 });
  assert.deepEqual(svgDimensions({ width: '2.54cm', height: '36pt' }), { width: 96, height: 48 });
  assert.deepEqual(svgDimensions({ width: '23.25', height: '12.125px' }, 4), { width: 93, height: 49 });
  assert.deepEqual(svgDimensions({ viewBox: '0 0 4096 610' }, 4), { width: 16384, height: 2440 });
  for (const scale of [0, -1, 1.5, 5]) assert.throws(() => svgDimensions({}, scale), /倍率/);
  assert.throws(() => svgDimensions({ width: '0' }), /正数/);
  assert.throws(() => svgDimensions({ viewBox: '0 0 4097 1' }, 4), /过大/);
  assert.throws(() => svgDimensions({ viewBox: '0 0 4096 611' }, 4), /过大/);
  console.log('✓ SVG  viewBox 原点和分隔符、单边推算、百分比、单位换算、1–4 倍、边长和总像素限制');
  for (const file of [{ name: '示例.avif' }, { name: 'IMG.AViF', type: '' }, { type: 'image/avif' },
    { name: 'data', type: 'IMAGE/AVIF' }, { type: 'image/avif; codecs=av01' }]) {
    assert.equal(isAVIF(file), true);
    assert.equal(isSupportedFile(file), true);
  }
  for (const file of [{}, { name: 'x.avif.tmp' }, { name: 'xavif' }, { type: 'image/avifx' },
    { name: 'a.heic', type: 'image/heic' }, { type: 'application/octet-stream' }]) {
    assert.equal(isAVIF(file), false);
    assert.equal(isSupportedFile(file), false);
  }
  for (const ext of ['png', 'JPG', 'jpeg', 'webp', 'BMP', 'gif', 'SVG']) {
    assert.equal(isSupportedFile({ name: 'test.' + ext }), true);
    assert.equal(isAVIF({ name: 'test.' + ext }), false);
  }
  console.log('✓ AVIF  大小写后缀、仅 MIME、有参数的 MIME、反例与原导入格式识别');
}
console.log('ImageForge Local 增量自检全部通过。');

// PDF 深度验收。与上面的 xref 逆向读取交叉检查，先从字节 0 顺序扫描，再用实测位置核对目录。
{
  const { PdfWriter } = globalThis.IF;
  // 含非对称色块的 15:1 和 1:15 RGB JPEG，生成时已用 Pillow 解码，运行时只需 Node。
  // COM 段故意含有 endstream、endobj、xref 和 %%EOF 文本，禁止靠查找关键词分隔二进制。
  const [wide, tall] = [
    [3000, 200, 4173, 0x95b5a4a2, 'eNr7f+P/AwYBLzdPNwZGRgYGRiBk+P+PQZHhewNXal5KcUlRamIuiJWflMVVUZSaxqWq6urv9v82gzMDKwsQMININlZWNg5eDg52dg4Bbh5OXmEBEWEhASEhEXFZSRExGTEhISllKRk5eUVFRRFJFXUVBTVZBUUFkCGMrGxsHOwc/Bwc/AqiQqIKJIP/BxgEORhOcO9gZlRiYBJkZBZk/H+EQQzoG6BPkAE7B1BcRABNFOjbIwwSjGCALMrGys4ClNETBIoysbFxIyRZD7IJOjk3NrEIiYolPWQUFlFUMnQMTF64KPH/LQYeZkagI5gFGewZrhxQvpUA1dPY0BjVwDAKkADTD6afIlA2hwSH6IrRIBkFo2AUjIJRMOCA43CcNO/bW/d0Y6P2an9e//vim28Zt8zj42tDdR4ZmH4vfvrnc3VZuvx10zluzOV28eeN0wr/Fkce8Ng4WstjApbEdDfRK0XfdW4bnK7wYYy5ycA6h13ZbTSosKS7Q+d6tFc8fRe5LXHahxlMOzcxcFvwufWOBgwmEGydKxEeePrO5pzDug8NWItTGMQKZHqlRgMGEyhzWxmsWzx9Z9rNtuhDCVzPTjDoPLCUMhkNGEzgJlaSGOuuX3R2M8/2lgOiZycwRB4oMskYDRhM0MO0qy/u6ew0yXzOBu3ZCgz/bwIAZLyU3w=='],
    [200, 3000, 4190, 0xc99d213f, 'eNr7f+P/AwYBLzdPNwZGRgYGRiBk+P+PQZHhewNXal5KcUlRamIuiJWflMVVUZSaxqWq6urv9v82gzMDKwsQMININlZWNg5eDg52dg4Bbh5OXmEBEWEhASEhEXFZSRExGTEhISllKRk5eUVFRRFJFXUVBTVZBUUFkCGMrGxsHOwc/Bwc/AqiQqIKJIP/BxgEObh3MJxgZlRiYBJkZBZk/H+EQQzoG6BPkAErB1BcRABNFOjbIwwSjGCALMrOxsEKlNEVBIqysDBxsMNl2ASbDrELObssesTIKiomnpicIqykbOjoFPj/FgMPMyPQDcyCDPYMVw4YvveBapE4w+65+AHMAN4ZzLPFYJxkA1m1/gaGUTAKRsEoGAWjYBSMglEwCkbBKBgFgxxw8nOv3XV786aamZv9P+tv2bOrfu0UU96y90d/7TRK/Ztuef78oqBJOybY6H2rsolZ2982733z3BgPPhBvOYTD9lIGxURGxVjF1m6TrK3Jh33vijcYdCswaDfs2vEARRFLa0mbmM7FVVf7ec1L4hgO6TQwrGN69Ri1IykkekkiYrPb6jAbk7sXK5g5NjEw7eBe3YfqAY9wj8Sks1JrIz5cLnd9wKN0goHrgd46CzKc1IBmDv//mwCk65zj']
  ].map(([width, height, length, checksum, encoded]) => {
    const jpeg = inflateSync(Buffer.from(encoded, 'base64'));
    assert.equal(jpeg.length, length);
    assert.equal(crc(jpeg), checksum);
    const sof = jpeg.indexOf(Buffer.from([0xff, 0xc0, 0, 17, 8]));
    assert.ok(sof > 0);
    assert.equal(jpeg.readUInt16BE(sof + 5), height);
    assert.equal(jpeg.readUInt16BE(sof + 7), width);
    assert.equal(jpeg[sof + 9], 3);
    return { width, height, jpeg };
  });
  const paper = { portrait: [210, 297], landscape: [297, 210] };
  const margins = { none: 0, narrow: 10, normal: 20 };
  const title = '本地图像 · 图册 <首页> & 彩色测试 🌈';
  const tolerance = 0.000002;

  function checkMatrix(box, cm, image, options) {
    const { width, height } = image;
    const [a, b, c, d, x, y] = cm;
    assert.equal(cm.length, 6);
    assert.ok(cm.every(Number.isFinite));
    assert.ok(a > 0 && d > 0 && b === 0 && c === 0, 'cm 不得翻转、旋转或倾斜图片');
    const auto = options.layout === 'auto';
    const [w, h] = auto ? [width, height] : paper[options.layout].map(mm => mm * 360 / 127);
    const gap = auto ? 0 : margins[options.margin] * 360 / 127;
    const innerW = w - 2 * gap, innerH = h - 2 * gap;
    const fitToWidth = width * innerH > height * innerW;
    const dw = fitToWidth ? innerW : innerH * width / height;
    const dh = fitToWidth ? innerW * height / width : innerH;
    const expected = [w, h, dw, dh, (w - dw) / 2, (h - dh) / 2];
    const actual = [...box, a, d, x, y];
    actual.forEach((value, i) => assert.ok(Math.abs(value - expected[i]) <= tolerance,
      '页框或 cm 坐标错误，期望 ' + expected[i] + '，得到 ' + value));
    const gaps = [x, y, box[0] - x - a, box[1] - y - d];
    assert.ok(gaps.every(g => g >= gap - tolerance), '图片越过页边距');
    assert.ok(Math.abs(gaps[0] - gaps[2]) <= tolerance && Math.abs(gaps[1] - gaps[3]) <= tolerance);
  }

  function auditPDF(data, images, options) {
    let pos = 0;
    const starts = [0], lengths = [], records = [], matrices = [];
    function consume(expected) {
      const bytes = typeof expected === 'string' ? Buffer.from(expected) : expected;
      assert.ok(data.subarray(pos, pos + bytes.length).equals(bytes), 'PDF 结构或载荷错误，字节 ' + pos);
      pos += bytes.length;
    }
    function readLine() {
      const end = data.indexOf(10, pos);
      assert.ok(end >= pos);
      const text = data.toString('latin1', pos, end);
      pos = end + 1;
      return text;
    }
    function readObject() {
      const id = starts.length;
      starts.push(pos);
      consume(id + ' 0 obj\n');
      const line = readLine();
      let payload = null, dict = line, start = null;
      const field = line.match(/ \/Length (\d+) >>$/);
      if (field) {
        const size = Number(field[1]);
        const at = pos - 1 - field[1].length - 3;
        lengths.push({ at, size });
        dict = line.slice(0, field.index) + ' >>';
        consume('stream\n');
        start = pos;
        payload = data.subarray(pos, pos + size);
        assert.equal(payload.length, size);
        pos += size;
        consume('\nendstream\n');
      }
      consume('endobj\n');
      return { dict, payload, start };
    }

    consume(Buffer.from('255044462d312e340a25e2e3cfd30a', 'hex'));
    const hasTitle = Boolean(options.title);
    const first = hasTitle ? 4 : 3;
    const kids = images.map((_, i) => (first + i * 3) + ' 0 R').join(' ');
    assert.equal(readObject().dict, '<< /Type /Catalog /Pages 2 0 R' + (hasTitle ? ' /Metadata 3 0 R' : '') + ' >>');
    assert.equal(readObject().dict, '<< /Type /Pages /Count ' + images.length + ' /Kids [' + kids + '] >>');
    let utf8Extra = 0;
    if (hasTitle) {
      const xmp = readObject();
      assert.equal(xmp.dict, '<< /Type /Metadata /Subtype /XML >>');
      const xml = new TextDecoder('utf-8', { fatal: true }).decode(xmp.payload);
      assert.ok(xmp.payload.equals(Buffer.from(xml, 'utf8')));
      assert.ok(xml.startsWith('<?xpacket begin="\ufeff"') && xml.endsWith('<?xpacket end="r"?>'));
      const escaped = xml.match(/<dc:title><rdf:Alt><rdf:li xml:lang="x-default">([^<]+)<\/rdf:li><\/rdf:Alt><\/dc:title>/);
      assert.ok(escaped);
      const decoded = escaped[1].replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
      assert.equal(decoded, options.title);
      utf8Extra = xmp.payload.length - xml.length;
      assert.ok(utf8Extra > 0, '标题须真实包含多字节 UTF-8 内容');
    }

    for (const image of images) {
      const id = starts.length;
      const page = readObject();
      const pattern = /^<< \/Type \/Page \/Parent 2 0 R \/MediaBox \[0 0 ([\d.]+) ([\d.]+)\] \/Resources << \/XObject << \/Im0 (\d+) 0 R >> >> \/Contents (\d+) 0 R >>$/;
      const ref = page.dict.match(pattern);
      assert.ok(ref);
      assert.equal(Number(ref[3]), id + 1);
      assert.equal(Number(ref[4]), id + 2);
      const object = readObject();
      assert.equal(object.dict, '<< /Type /XObject /Subtype /Image /Width ' + image.width + ' /Height ' + image.height +
        ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode >>');
      assert.ok(object.payload.equals(image.jpeg), '嵌入 JPEG 内容或顺序有误');
      const content = readObject();
      assert.equal(content.dict, '<<  >>');
      const ops = content.payload.toString('latin1');
      assert.match(ops, /^q\n(-?[\d.]+ ){6}cm\n\/Im0 Do\nQ$/);
      const args = ops.split('\n')[1].split(' ').slice(0, 6);
      matrices.push({ at: content.start + 2, args });
      checkMatrix([Number(ref[1]), Number(ref[2])], args.map(Number), image, options);
    }

    const xref = pos;
    consume('xref\n0 ' + starts.length + '\n');
    for (const [id, offset] of starts.entries()) {
      records.push(pos);
      const record = data.subarray(pos, pos + 20);
      assert.equal(record.byteLength, 20);
      assert.equal(record.indexOf(10), 19, '每条 xref 含行尾必须恰为 20 字节');
      assert.match(record.toString('latin1'), id ? /^\d{10} 00000 n \n$/ : /^0000000000 65535 f \n$/);
      assert.equal(Number(record.toString('latin1', 0, 10)), offset, 'xref 未指向实测对象开头');
      pos += 20;
    }
    consume('trailer\n<< /Size ' + starts.length + ' /Root 1 0 R >>\nstartxref\n');
    const startxref = pos;
    consume(String(xref) + '\n%%EOF');
    assert.equal(pos, data.length);
    return { starts, lengths, records, matrices, xref, startxref, utf8Extra };
  }

  // 唯一改动限于内存中的测试副本。每次只破坏一个字段，验证解析器确实拒绝。
  function negativeCases(data, images, options, audit) {
    let rejected = 0;
    function reject(changed) {
      assert.throws(() => auditPDF(changed, images, options), { code: 'ERR_ASSERTION' });
      rejected++;
    }
    function change(at, text) {
      assert.ok(at >= 0 && at + text.length <= data.length);
      const changed = Buffer.from(data);
      changed.write(text, at, text.length, 'ascii');
      assert.ok(!changed.equals(data));
      reject(changed);
    }
    const { starts, lengths, records, matrices, xref, startxref, utf8Extra } = audit;
    const offset = (id, n) => change(records[id], String(n).padStart(10, '0'));
    for (let i = 1; i < starts.length; i++) {
      change(starts[i], 'X');
      offset(i, starts[i] + 1);
    }
    for (const { at, size } of lengths) {
      assert.equal(data.toString('latin1', at, at + String(size).length), String(size));
      change(at, String(size + 1));
    }
    // 模拟把 UTF-16 代码单元数当作 UTF-8 字节数的三种错误。
    change(lengths[0].at, String(lengths[0].size - utf8Extra));
    offset(4, starts[4] - utf8Extra);
    change(startxref, String(xref - utf8Extra));
    change(startxref, String(xref + 1));
    change(records[0] + 17, 'n');
    change(records[1] + 17, 'f');
    const pad = records[1] + 18;
    reject(Buffer.concat([data.subarray(0, pad), data.subarray(pad + 1)])); // 19 字节
    reject(Buffer.concat([data.subarray(0, pad), Buffer.from(' '), data.subarray(pad)])); // 21 字节
    for (const { at, args } of matrices) {
      let p = at;
      for (const field of args) {
        change(p, field[0] === '1' ? '2' : '1');
        p += field.length + 1;
      }
    }
    change(data.indexOf('/Count ') + 7, '9');
    change(data.indexOf('/Parent ') + 8, '1');
    change(data.indexOf('/DCTDecode') + 1, 'X');
    reject(Buffer.concat([data, Buffer.from('\n')]));
    return rejected;
  }

  let docs = 0, pages = 0, entries = 0, rejected = 0;
  async function checkDocument(images, options, corrupt = false) {
    const writer = new PdfWriter(options);
    for (const image of images) writer.add(image.jpeg, image.width, image.height);
    const data = Buffer.from(writer.finish());
    assert.ok(data.equals(Buffer.from(await writer.blob().arrayBuffer())));
    const audit = auditPDF(data, images, options);
    if (corrupt) rejected = negativeCases(data, images, options, audit);
    entries += audit.records.length;
    pages += images.length;
    docs++;
  }
  for (const layout of ['auto', 'portrait', 'landscape']) {
    for (const margin of Object.keys(margins)) {
      await checkDocument([wide], { layout, margin });
      await checkDocument([tall], { layout, margin });
      await checkDocument([tall, wide, tall], { layout, margin, title }, layout === 'landscape' && margin === 'narrow');
    }
  }
  // 让后部对象编号达到三位、偏移达到七位，并让元数据占用数千个多字节字符。
  await checkDocument(Array.from({ length: 257 }, (_, i) => i % 2 ? wide : tall),
    { layout: 'auto', margin: 'none', title: title.repeat(256) });
  assert.throws(() => new PdfWriter({ title: '含\0非法字符' }), /标题/);
  assert.throws(() => new PdfWriter({ title: '\ud800' }), /标题/);
  assert.deepEqual([docs, pages, entries], [28, 302, 1000]);
  assert.ok(rejected > 0);
  console.log('✓ PDF 顺序扫描  ' + docs + ' 份、' + pages + ' 页、' + entries +
    ' 条 20 字节 xref；3000×200 / 200×3000 单页及多页、9 种页面配置、中文 XMP');
  console.log('✓ PDF 反例  拒绝 ' + rejected + ' 份损坏样本，含字节偏移、19/21 字节记录、流长、cm 矩阵和 UTF-8 错算');
}

// 与真机下载使用同一个分块函数。测试输入保留非零 byteOffset，防止越界读取整个底层缓冲区。
{
  const { imageDataURL } = globalThis.IF;
  const jpeg = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAACAAMDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAP/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABQb/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCACTJv/9k=', 'base64');
  const webp = Buffer.from('UklGRjYAAABXRUJQVlA4ICoAAACQAQCdASoDAAIAAUAmJaACdLoAA5gA/tom/+fmf7p/nfr1+j4UjiTgAAA=', 'base64');
  const check = async (src, mime, raw) => {
    const prefix = 'data:' + mime + ';base64,';
    const url = await imageDataURL(src, mime);
    assert.equal(url.slice(0, prefix.length), prefix);
    assert.equal(url.length, prefix.length + 4 * Math.ceil(raw.length / 3));
    assert.ok(url.slice(prefix.length) === Buffer.from(raw).toString('base64'), '编码或补位有误');
    assert.ok(Buffer.from(url.slice(prefix.length), 'base64').equals(raw));
  };
  for (const [mime, raw] of [['image/png', frames[0].png], ['image/jpeg', jpeg], ['image/webp', webp],
    ['image/bmp', bmps.get('13×7')], ['image/x-icon', ico]]) {
    await check(raw, mime, raw);
    await check(new Blob([raw], {type: mime}), mime, raw);
  }
  const w = 2049, h = 1024;
  const pixels = new Uint8Array(w * h * 4);
  for (let i = 0; i < pixels.length; i++) pixels[i] = (i * 17 ^ (i >>> 8)) & 255;
  const big = encodeBMP(w, h, pixels);
  assert.ok(big.byteLength > 5 * 1024 ** 2);
  const step = 3 * 65536;
  let reads = 0;
  class TracedBlob extends Blob {
    arrayBuffer() { throw new Error('大文件不应整块读取'); }
    slice(start, end) {
      assert.equal(start, reads++ * step);
      assert.equal(end - start, step);
      return super.slice(start, end);
    }
  }
  const blob = new TracedBlob([big], {type: 'image/bmp'});
  await check(blob, blob.type, big);
  assert.equal(reads, Math.ceil(big.length / step));
  await check(big, blob.type, big);
  // 同时检查旧浏览器的 btoa 路径和两种末尾补位，不改动全局原型。
  class LegacyBytes extends Uint8Array { get toBase64() { return undefined; } }
  const legacy = new LegacyBytes(big);
  for (const n of [0,1,2,3,step-1,step,step+1,step+2,big.length-1]) {
    await check(legacy.subarray(1, n + 1), blob.type, big.subarray(1,n + 1));
  }
  const controller = new AbortController();
  const interrupted = imageDataURL(new Blob([big], { type: blob.type }), blob.type, controller.signal);
  controller.abort();
  await assert.rejects(interrupted, { name: 'AbortError' });
  await assert.rejects(imageDataURL(big, 'image/jpg'), /格式/);
  console.log('✓ Data URL  PNG、JPEG、WebP、BMP、ICO 的 MIME 和字节一致；' +
    big.byteLength + ' 字节 BMP 分 ' + reads + ' 块，含旧版回退、补位与取消');
}

{
  const { svgDimensions, isAVIF, isSupportedFile } = globalThis.IF;
  for (const attrs of [
    [{viewBox: '0 0 24 24'}, 24, 24],
    [{viewBox: '-10 -10 120.5 60.5'}, 120.5, 60.5],
    [{viewBox: '-5.25 1.75 10.1 7.125'}, 10.1, 7.125],
    [{width: '100mm', height: '50mm'}, 9600 / 25.4, 4800 / 25.4],
    [{width: '100mm', viewBox: '0 0 3 2'}, 9600 / 25.4, 6400 / 25.4],
    [{width: '100%', viewBox: '-10 -10 120.5 60.5'}, 120.5, 60.5],
    [{width: '100%', height: '100%'}, 300, 150],
    [{width: '0.05px', height: '0.125px'}, 0.05, 0.125]
  ]) {
    const [input, width, height] = attrs;
    for (let scale = 1; scale <= 4; scale++) {
      const actual = svgDimensions(input, scale);
      assert.deepEqual(actual, {width: Math.max(1, Math.round(width*scale)), height: Math.max(1, Math.round(height*scale))});
      assert.ok(Object.values(actual).every(n => Number.isSafeInteger(n) && n > 0));
    }
  }
  for (const width of [NaN, 'NaN', '0%', '-25%', 'Infinity', '1e600', '10mm!']) {
    assert.throws(() => svgDimensions({ width, viewBox: '0 0 120 60' }), /SVG/);
  }
  for (const viewBox of ['0 0 1 0', '0 0 -1 3', '0 0 1e600 50', '0 0 5 0x23', '0 0 100,,22',
    '-1 1 3', '0 0 24 24 1', '0 0 NaN 4', '0 0 1e-300 1e-300']) {
    assert.throws(() => svgDimensions({viewBox}, 4), /viewBox/);
  }
  assert.deepEqual(svgDimensions({viewBox:'0 0 2000 1250'}, 4), {width:8000,height:5000});
  assert.deepEqual(svgDimensions({viewBox:'0 0 1e-6 1e-6'}, 4), {width:1,height:1});
  for (const viewBox of ['0 0 9e-7 9e-7','0 0 1e-12 1e-12','0 0 1e18 1e18','1e20 0 100 100']) {
    assert.throws(() => svgDimensions({width:24, height:24, viewBox}, 4), /精度/);
  }
  assert.throws(() => svgDimensions({viewBox:'0 0 2000 1251'}, 4), /过大/);
  assert.throws(() => svgDimensions({viewBox:'0 0 4096.25 1'}, 4), /过大/);
  assert.throws(() => svgDimensions({viewBox:'0 0 1 4096.25'}, 4), /过大/);
  console.log('✓ SVG  32 组倍率和取整、非法数值与 viewBox、单边 16384 和 4000 万像素边界');

  const candidates = [{name:'a.AvIf'}, {name:'b',type:'image/avif'}, {name:'c.AVIF',type:'application/octet-stream'}];
  assert.ok(candidates.every(f => isAVIF(f) && isSupportedFile(f)));
  // Node 没有 DOMParser 和图片解码器。注入浏览器对应的失败事件，检查两次解码均失败时的隔离和清理。
  // 真实 XML 及混合队列的转换、ZIP 与 PDF 下载另由下方 --browser 运行。
  const originals = new Map(['Image','HTMLImageElement','DOMParser','createImageBitmap'].map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  const refs = new Set(), create = URL.createObjectURL, revoke = URL.revokeObjectURL;
  try {
    URL.createObjectURL = b => { const url = create(b); refs.add(url); return url; };
    URL.revokeObjectURL = url => { assert.ok(refs.delete(url)); revoke(url); };
    globalThis.Image = class { set src(value) { if (value) queueMicrotask(() => this.onerror()); } };
    globalThis.HTMLImageElement = globalThis.Image;
    globalThis.createImageBitmap = async () => { throw new Error('模拟不支持原生解码'); };
    globalThis.DOMParser = class {
      parseFromString(text, mime) {
        assert.equal(text, '<svg><g></svg>');
        assert.equal(mime, 'image/svg+xml');
        return {documentElement:{localName:'svg', querySelector:selector => selector === 'parsererror'}};
      }
    };
    await assert.rejects(IF.decode(new Blob(['<svg><g></svg>'], {type:'image/svg+xml'})), /解析 SVG/);
    const failed = [];
    for (const candidate of candidates) {
      const bad = Object.assign(new Blob(['corrupt'], {type:candidate.type}), {name:candidate.name});
      await assert.rejects(IF.decode(bad), /无法解码 AVIF/);
      failed.push(candidate.name);
      assert.equal(refs.size, 0);
    }
    assert.deepEqual(failed, ['a.AvIf','b','c.AVIF']);
  } finally {
    URL.createObjectURL = create;
    URL.revokeObjectURL = revoke;
    for (const url of refs) revoke(url);
    for (const [name, desc] of originals) {
      if (desc) Object.defineProperty(globalThis, name, desc);
      else delete globalThis[name];
    }
  }
  console.log('✓ 异常路径  XML 解析错误处理、AVIF 大小写及 MIME、双路径解码失败与 URL 回收');
}

if (process.argv.includes('--browser')) {
  // 开发机的独立浏览器验收。只在显式指定时运行，便携包和网页均不依赖 Python 测试环境。
  const { fileURLToPath } = await import('node:url');
  const script = fileURLToPath(new URL('../work/extensions.py', import.meta.url));
  assert.ok(existsSync(script), '请在 ImageForge Local 项目源码目录内执行 --browser');
  const result = spawnSync(process.env.IMAGEFORGE_PYTHON || 'python', ['-B','-X','utf8',script],
    {encoding:'utf8', windowsHide:true, timeout:240000});
  process.stdout.write(result.stdout || '');
  process.stderr.write(result.stderr || '');
  assert.ifError(result.error);
  assert.equal(result.status, 0, '浏览器验收未通过');
}
console.log('ImageForge Local 深度回归全部通过。');
