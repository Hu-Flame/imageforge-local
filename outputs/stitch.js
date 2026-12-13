// 拼接与切片均在原图像素坐标系中计算。预览和导出共用同一组整数边界。
(() => {
  'use strict';
  const api = globalThis.IF = globalThis.IF || {};

  function stitchLayout(items, settings) {
    if (!items.length) throw new Error('请先添加要拼接的图片');
    const {gap = 0, margin = 0, unify = true, axis = 'vertical'} = settings;
    if (![gap, margin].every(n => Number.isSafeInteger(n) && n >= 0)) {
      throw new Error('图片间距和外边距须为非负整数');
    }
    const vertical = axis === 'vertical';
    const cross = vertical ? 'width' : 'height';
    const along = vertical ? 'height' : 'width';
    const maxCross = items.reduce((max, item) => Math.max(max, item[cross]), 0);
    let offset = margin;
    const rects = items.map(item => {
      const size = unify ? maxCross : item[cross];
      const length = Math.max(1, Math.round(item[along] * size / item[cross]));
      const edge = margin + Math.floor((maxCross - size) / 2);
      const rect = vertical
        ? {x: edge, y: offset, width: size, height: length}
        : {x: offset, y: edge, width: length, height: size};
      offset += length + gap;
      return rect;
    });
    return {[along]: offset - gap + margin, [cross]: maxCross + margin * 2, rects};
  }

  async function stitch(items, settings) {
    const {width, height, rects} = stitchLayout(items, settings);
    const output = api.canvas(width, height);
    try {
      const ctx = api.context(output);
      ctx.fillStyle = settings.bg || '#ffffff';
      ctx.fillRect(0, 0, width, height);
      for (let i = 0; i < items.length; i++) {
        settings.signal?.throwIfAborted();
        const source = await api.decode(items[i].file);
        try {
          settings.signal?.throwIfAborted();
          const r = rects[i];
          ctx.drawImage(source, r.x, r.y, r.width, r.height);
        } finally {
          api.release(source);
        }
        settings.onProgress?.(i + 1, items.length);
      }
      settings.signal?.throwIfAborted();
      return output;
    } catch (err) {
      api.dispose(output);
      throw err;
    }
  }

  function tileRect(w, h, rows, cols, index) {
    if (![w, h, rows, cols].every(n => Number.isSafeInteger(n) && n > 0)) {
      throw new Error('图片宽高和网格行列数须为正整数');
    }
    if (rows > h || cols > w) throw new Error('切片数量过多，每个切片至少需要 1 × 1 像素');
    if (!Number.isSafeInteger(index) || index < 0 || index >= rows * cols) {
      throw new Error('切片序号超出范围');
    }
    const row = Math.floor(index / cols), col = index % cols;
    // 对分界线取整，不能先取整单格宽高，否则最后一行或一列会丢像素。
    const x = Math.floor(w * col / cols), y = Math.floor(h * row / rows);
    return {
      x, y,
      width: Math.floor(w * (col + 1) / cols) - x,
      height: Math.floor(h * (row + 1) / rows) - y
    };
  }

  function cutTile(source, rect, settings) {
    const {x, y, width, height} = rect;
    const output = api.canvas(width, height);
    try {
      const ctx = api.context(output);
      api.fill(ctx, {format: settings.format, bg: settings.bg});
      ctx.drawImage(source, x, y, width, height, 0, 0, width, height);
      return output;
    } catch (err) {
      api.dispose(output);
      throw err;
    }
  }

  Object.assign(api, {stitchLayout, stitch, tileRect, cutTile});
})();
