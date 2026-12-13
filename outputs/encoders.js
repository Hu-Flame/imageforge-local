// 经典脚本可直接从 file:// 打开。二进制函数也用于 Node 自检。
(() => {
  'use strict';
  const IF = globalThis.IF = globalThis.IF || {};

  // BITMAPFILEHEADER + BITMAPINFOHEADER，24 位 BI_RGB，输入已由流水线铺底。
  function encodeBMP(w, h, rgba) {
    const stride = Math.ceil(w * 3 / 4) * 4;
    const length = 54 + stride * h;
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 ||
        length > 0xffffffff || rgba.length !== w * h * 4) {
      throw new Error('BMP 尺寸或像素数据无效');
    }
    const data = new Uint8Array(length);
    const v = new DataView(data.buffer);
    v.setUint16(0, 0x4d42, true); // BM
    v.setUint32(2, length, true);
    v.setUint32(10, 54, true);
    v.setUint32(14, 40, true);
    v.setInt32(18, w, true);
    v.setInt32(22, h, true);
    v.setUint16(26, 1, true);
    v.setUint16(28, 24, true);
    v.setUint32(34, stride * h, true);
    for (let y = 0; y < h; y++) {
      let src = y * w * 4;
      let dst = 54 + (h - 1 - y) * stride; // 正高度 BMP 从底行开始，行尾补零
      for (let x = 0; x < w; x++, src += 4) {
        data[dst++] = rgba[src + 2];
        data[dst++] = rgba[src + 1];
        data[dst++] = rgba[src];
      }
    }
    return data;
  }

  // 子图由浏览器编码。检查 PNG 块边界，避免将截断的子图写入图标。
  function checkPNG(png, size) {
    if (!(png instanceof Uint8Array) || png.length < 33) return false;
    const v = new DataView(png.buffer, png.byteOffset, png.byteLength);
    if (v.getUint32(0) !== 0x89504e47 || v.getUint32(4) !== 0x0d0a1a0a ||
        v.getUint32(8) !== 13 || v.getUint32(12) !== 0x49484452 ||
        v.getUint32(16) !== size || v.getUint32(20) !== size) return false;
    let hasPixels = false;
    for (let p = 33; p + 12 <= png.length;) {
      const length = v.getUint32(p), kind = v.getUint32(p + 4);
      p += length + 12;
      if (kind === 0x49444154 && length) hasPixels = true; // IDAT
      if (kind === 0x49454e44) return hasPixels && length === 0 && p === png.length; // IEND
    }
    return false;
  }

  function encodeICO(frames) {
    if (!frames.length || frames.length > 256) throw new Error('请选择图标尺寸');
    let offset = 6 + 16 * frames.length;
    const length = frames.reduce((n, f) => n + f.png.byteLength, offset);
    if (length > 0xffffffff) throw new Error('ICO 文件过大');
    const data = new Uint8Array(length);
    const v = new DataView(data.buffer);
    v.setUint16(2, 1, true); // ICONDIR，保留字为 0，类型为图标
    v.setUint16(4, frames.length, true);
    frames.forEach(({ size, png }, i) => {
      if (!Number.isInteger(size) || size < 1 || size > 256 || !checkPNG(png, size)) {
        throw new Error('ICO 子图需要尺寸匹配的正方形 PNG');
      }
      const p = 6 + i * 16;
      data[p] = data[p + 1] = size === 256 ? 0 : size;
      v.setUint16(p + 4, 1, true);
      v.setUint16(p + 6, 32, true);
      v.setUint32(p + 8, png.byteLength, true);
      v.setUint32(p + 12, offset, true);
      data.set(png, offset);
      offset += png.byteLength;
    });
    return data;
  }

  // 保持原图比例，四周留透明区域。预览与导出共用同一绘制过程。
  function iconCanvas(source, size) {
    if (!Number.isInteger(size) || size < 1 || size > 256) throw new Error('图标尺寸无效');
    const target = IF.canvas(size, size);
    try {
      const ctx = target.getContext('2d');
      if (!ctx) throw new Error('浏览器无法分配图标画布');
      const ratio = size / Math.max(source.width, source.height);
      const w = Math.max(1, Math.round(source.width * ratio));
      const h = Math.max(1, Math.round(source.height * ratio));
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(source, Math.floor((size - w) / 2), Math.floor((size - h) / 2), w, h);
      return target;
    } catch (error) {
      IF.dispose(target);
      throw error;
    }
  }

  async function rasterBlob(canvas, type, quality) {
    const blob = canvas.convertToBlob
      ? await canvas.convertToBlob({ type, quality })
      : await new Promise(resolve => canvas.toBlob(resolve, type, quality));
    // 部分浏览器遇到不支持的格式会静默导出 PNG。
    if (!blob || !blob.size || blob.type !== type) throw new Error('浏览器无法编码为 ' + type);
    return blob;
  }

  async function encode(canvas, { format, quality = 85, sizes = [] }) {
    if (format === 'bmp') {
      const { width, height } = canvas;
      const { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
      return new Blob([encodeBMP(width, height, data)], { type: 'image/bmp' });
    }
    if (format === 'ico') {
      const frames = [];
      for (const size of new Set(sizes)) {
        const icon = iconCanvas(canvas, size);
        try {
          const blob = await rasterBlob(icon, 'image/png');
          frames.push({ size, png: new Uint8Array(await blob.arrayBuffer()) });
        } finally {
          IF.dispose(icon);
        }
      }
      return new Blob([encodeICO(frames)], { type: 'image/x-icon' });
    }
    if (!['png', 'jpeg', 'webp'].includes(format)) throw new Error('未知输出格式');
    return rasterBlob(canvas, 'image/' + format, Math.min(100, Math.max(1, quality)) / 100);
  }

  Object.assign(IF, { encodeBMP, encodeICO, iconCanvas, encode });
})();
