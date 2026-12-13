// 取模和预览由同一次量化产生，透明像素按黑底合成。
(() => {
  'use strict';
  const IF = globalThis.IF = globalThis.IF || {};
  const hex = Array.from({ length: 256 }, (_, i) => i.toString(16).toUpperCase().padStart(2, '0'));

  function monochrome(src, pixels, w, h, opts) {
    const { direction = 'horizontal', threshold = 128, invert = false, dither = false } = opts;
    const vertical = direction === 'vertical';
    const stride = vertical ? w : Math.ceil(w / 8);
    const bytes = new Uint8Array(stride * (vertical ? Math.ceil(h / 8) : h));
    // 左右各设一个哨兵，不把边界误差传给另一侧。只保留当前和下一行。
    // 误差与 JS 的灰度运算同用双精度，避免中途转为单精度改变临界像素。
    let line = new Float64Array(w + 2);
    let next = new Float64Array(w + 2);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const gray = (299 * src[i] + 587 * src[i + 1] + 114 * src[i + 2]) * src[i + 3] / 255000;
        const sample = Math.min(255, Math.max(0, gray + line[x + 1]));
        let white = sample >= threshold;
        if (dither) {
          // Floyd–Steinberg：右、左下、下、右下分别接收 7、3、5、1 份误差。
          const err = (sample - (white ? 255 : 0)) / 16;
          line[x + 2] += err * 7;
          next[x] += err * 3;
          next[x + 1] += err * 5;
          next[x + 2] += err;
        }
        if (invert) white = !white;
        if (white) {
          if (vertical) bytes[(y >> 3) * stride + x] |= 1 << (y & 7);
          else bytes[y * stride + (x >> 3)] |= 0x80 >> (x & 7);
        }
        pixels[i] = pixels[i + 1] = pixels[i + 2] = white ? 255 : 0;
        pixels[i + 3] = 255;
      }
      if (dither) {
        [line, next] = [next, line];
        next.fill(0);
      }
    }
    return bytes;
  }

  function rgb565(src, pixels, little) {
    const bytes = new Uint8Array(src.length / 2);
    const view = new DataView(bytes.buffer);
    for (let i = 0; i < src.length; i += 4) {
      const a = src[i + 3] / 255;
      const r = Math.round(src[i] * a) >> 3;
      const g = Math.round(src[i + 1] * a) >> 2;
      const b = Math.round(src[i + 2] * a) >> 3;
      view.setUint16(i / 2, (r << 11) | (g << 5) | b, little);
      pixels[i] = (r << 3) | (r >> 2);
      pixels[i + 1] = (g << 2) | (g >> 4);
      pixels[i + 2] = (b << 3) | (b >> 2);
      pixels[i + 3] = 255;
    }
    return bytes;
  }

  function identifier(name = 'image') {
    const value = String(name).replace(/[^a-zA-Z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);
    if (!value) return 'image';
    const keyword = /^(auto|break|case|char|const|continue|default|do|double|else|enum|extern|float|for|goto|if|inline|int|long|register|restrict|return|short|signed|sizeof|static|struct|switch|typedef|union|unsigned|void|volatile|while|bool|true|false|main|alignas|alignof|constexpr|nullptr|static_assert|thread_local|typeof|typeof_unqual)$/;
    const standard = /^(?:u?int\w*_t|(?:U?INT\w*|PTRDIFF|SIG_ATOMIC|SIZE|WCHAR|WINT)_(?:MAX|MIN|WIDTH))$/;
    return /^\d/.test(value) || keyword.test(value) || standard.test(value) ? 'img_' + value : value;
  }

  function toArray(rgba, width, height, options = {}) {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
        rgba.length !== width * height * 4) throw new Error('取模尺寸或像素数据无效');
    const pixels = new Uint8ClampedArray(rgba.length);
    const color = options.mode === 'rgb565';
    const little = options.endian === 'little';
    const bytes = color
      ? rgb565(rgba, pixels, little)
      : monochrome(rgba, pixels, width, height, options);
    const name = identifier(options.name);
    const macro = name.toUpperCase();
    const guard = 'IMAGEFORGE_' + macro + '_H';
    const description = color
      ? 'RGB565 逐行，小端 MCU 直接按内存发送，' + (little ? '低字节在前' : '高字节在前')
      : '1 位，白为 1，末位补零，' + (options.direction === 'vertical'
        ? '纵向每 8 行一页，从左到右，最低位在上'
        : '横向逐行，最高位在左');
    const type = color ? 'uint16_t' : 'uint8_t';
    const step = color ? 2 : 1;
    const lines = [
      '#ifndef ' + guard, '#define ' + guard,
      '#include <stdint.h>', '',
      '/* ' + description + '。共 ' + bytes.length + ' 字节。 */',
      '#define ' + macro + '_WIDTH ' + width,
      '#define ' + macro + '_HEIGHT ' + height, '',
      'static const ' + type + ' ' + name + '[' + bytes.length / step + '] = {'
    ];
    // 小端 MCU 把每个 uint16_t 的低位字节放在低地址。
    const row = [];
    for (let i = 0; i < bytes.length; i += step) {
      row.push('0x' + (color ? hex[bytes[i + 1]] : '') + hex[bytes[i]]);
      if (row.length === (color ? 10 : 16) || i + step === bytes.length) {
        lines.push('    ' + row.join(', ') + ',');
        row.length = 0;
      }
    }
    lines.push('};', '', '#endif  /* ' + guard + ' */', '');
    return { pixels, bytes, code: lines.join('\n') };
  }

  IF.toArray = toArray;
})();
