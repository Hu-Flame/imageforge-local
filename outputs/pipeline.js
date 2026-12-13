// 图像解码、变换与水印。画布交给调用者后，用 dispose / release 结束其生命周期。
(() => {
  'use strict';
  const api = globalThis.IF = globalThis.IF || {};
  const MAX_EDGE = 16384, MAX_PIXELS = 40000000;

  function isAVIF(file) {
    return /\.avif$/i.test(file?.name || '') || /^image\/avif(?:\s*;|$)/i.test(file?.type || '');
  }

  function isSVG(file) {
    return /\.svg$/i.test(file?.name || '') || /^image\/svg\+xml(?:\s*;|$)/i.test(file?.type || '');
  }

  function isSupportedFile(file) {
    return /\.(png|jpe?g|webp|bmp|gif)$/i.test(file?.name || '') || isSVG(file) || isAVIF(file);
  }

  function checkSize(width, height) {
    if (![width, height].every(n => Number.isSafeInteger(n) && n > 0)) {
      throw new Error('图像宽度和高度须为正整数');
    }
    if (width > MAX_EDGE || height > MAX_EDGE || width * height > MAX_PIXELS) {
      throw new Error('画布过大（' + width + ' × ' + height + '），请将单边缩至 16384 以内，总像素不超过 4000 万');
    }
  }

  function htmlCanvas(width, height) {
    const el = document.createElement('canvas');
    el.width = width;
    el.height = height;
    return el;
  }

  function canvas(width, height) {
    checkSize(width, height);
    return typeof OffscreenCanvas === 'function'
      ? new OffscreenCanvas(width, height)
      : htmlCanvas(width, height);
  }

  function dispose(c) {
    if (c) c.width = c.height = 0;
  }

  function release(source) {
    if (!source) return;
    if (typeof source.close === 'function') source.close();
    else if (source.getContext) dispose(source);
    // Chromium 中对离屏 Image 移除属性会留下分离的 IMG 节点。重置为空源后可回收。
    else if (source instanceof HTMLImageElement) source.src = '';
  }

  function context(c) {
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('浏览器无法分配画布，请缩小尺寸后重试');
    ctx.imageSmoothingQuality = 'high';
    return ctx;
  }

  const external = /@import\b|url\(\s*['"]?[^#'"\s]/i;

  // 仅在样式含外部引用时解析。独立构造的样式表不加载 @import，
  // 按声明过滤可保留同一规则中的本地配色和 url(#渐变)。
  function localStyles(css, inline = false) {
    if (!external.test(css)) return css;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(inline ? 'svg{' + css + '}' : css);
    const kept = [];
    for (const rule of sheet.cssRules) {
      const style = rule.style;
      if (style) {
        for (const name of Array.from(style)) {
          if (external.test(style.getPropertyValue(name))) style.removeProperty(name);
        }
      }
      const safe = inline ? style?.cssText : rule.cssText;
      if (safe && !external.test(safe)) kept.push(safe);
      if (inline) break;
    }
    return kept.join('\n');
  }

  // 独立 SVG 没有父容器。百分比等相对尺寸沿用 viewBox 的宽高比，
  // 绝对尺寸按 96 CSS px / in 换算。保留小数，乘倍率后只取整一次。
  function svgViewport({width, height, viewBox}, scale, minSvgEdge) {
    if (!Number.isInteger(scale) || scale < 1 || scale > 4) {
      throw new Error('SVG 栅格化倍率须为 1 至 4 的整数');
    }
    if (!Number.isSafeInteger(minSvgEdge) || minSvgEdge < 0) {
      throw new Error('SVG 长边下限须为非负整数');
    }
    // SVG 坐标在浏览器中以单精度表示。过大或下溢为零的尺寸会让有内容的图变成空白。
    function representable(value) {
      const n = Math.fround(value);
      return Number.isFinite(n) && (value === 0 || n !== 0);
    }
    let box;
    if (viewBox != null) {
      const parts = String(viewBox).trim().split(/\s*,\s*|\s+/, 5);
      box = parts.map(Number);
      if (parts.length !== 4 || !parts.every(n => /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(n))
          || !box.every(representable) || box[2] <= 0 || box[3] <= 0) {
        throw new Error('SVG viewBox 须包含四个有效数值，宽度和高度必须为正数');
      }
    }
    const units = {px: 1, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, q: 96 / 101.6, pt: 96 / 72, pc: 16};
    function length(value) {
      const text = String(value ?? '').trim();
      if (!text || /^auto$/i.test(text)) return 0;
      const match = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)(px|in|cm|mm|q|pt|pc|%|em|rem|ex|ch|vw|vh|vmin|vmax)?$/i.exec(text);
      const unit = (match?.[2] || 'px').toLowerCase();
      const size = Number(match?.[1]) * (units[unit] ?? 1);
      if (!representable(size) || size <= 0) throw new Error('SVG 宽度和高度必须为有效正数');
      if (!units[unit]) return 0;
      return size;
    }
    let w = length(width), h = length(height);
    // 两边都从 viewBox 取得时不要按宽高比回算；浮点误差会让半像素被错误舍去。
    if (!box) {
      w ||= 300;
      h ||= 150;
    } else if (!w && !h) {
      w = box[2];
      h = box[3];
    } else if (!w) {
      w = box[2] * (h / box[3]);
    } else if (!h) {
      h = box[3] * (w / box[2]);
    }
    // 小尺寸矢量图生成多尺寸 ICO 时，直接按最大目标帧解析，避免放大低分辨率位图。
    const factor = Math.max(scale, minSvgEdge / Math.max(w, h));
    const targetWidth = Math.max(1, Math.round(w * factor));
    const targetHeight = Math.max(1, Math.round(h * factor));
    checkSize(targetWidth, targetHeight);
    // Chrome / Edge 可能成功解码却把极小视口或极端缩小的实色图画成透明。
    // 检查坐标范围，不借助输出透明度判断，以保留本身就透明的素材。
    const vw = box ? box[2] : w, vh = box ? box[3] : h;
    if (Math.min(vw, vh) < 1e-6 || Math.max(vw / targetWidth, vh / targetHeight) > 1e15 ||
        (box && (Math.fround(box[0] + vw) === Math.fround(box[0]) ||
                 Math.fround(box[1] + vh) === Math.fround(box[1])))) {
      throw new Error('SVG viewBox 超出浏览器绘制精度，请调整坐标范围后重试');
    }
    return {width: targetWidth, height: targetHeight, viewBox: box ? viewBox : '0 0 ' + w + ' ' + h};
  }

  function svgDimensions(attrs, scale = 1, minSvgEdge = 0) {
    const {width, height} = svgViewport(attrs, scale, minSvgEdge);
    return {width, height};
  }

  // SVG 以独立图片解码，永不插入页面。去掉活动内容和外部引用。
  async function svgBlob(file, scale, minSvgEdge) {
    const xml = await file.text();
    if (/<!ENTITY\s/i.test(xml)) throw new Error('暂不支持包含自定义实体的 SVG');
    const root = new DOMParser().parseFromString(xml, 'image/svg+xml').documentElement;
    if (!root || root.localName !== 'svg' || (root.namespaceURI && root.namespaceURI !== 'http://www.w3.org/2000/svg')
        || root.querySelector('parsererror')) {
      throw new Error('无法解析 SVG 文件');
    }
    root.querySelectorAll('script, foreignObject, animate, animateTransform, animateMotion, set').forEach(el => el.remove());
    for (const el of [root, ...root.querySelectorAll('*')]) {
      if (el.localName === 'style') el.textContent = localStyles(el.textContent);
      for (const attr of Array.from(el.attributes)) {
        if (attr.localName === 'style') attr.value = localStyles(attr.value, true);
        const value = attr.value.trim();
        const linked = /^(href|src)$/i.test(attr.localName);
        if (/^on/i.test(attr.localName) || external.test(value)
          || (linked && !/^(#|data:image\/(png|jpeg|webp|gif|bmp);base64,)/i.test(value))) {
          el.removeAttributeNode(attr);
        }
      }
    }
    const {width, height, viewBox} = svgViewport({
      width: root.style?.width || root.getAttribute('width'),
      height: root.style?.height || root.getAttribute('height'),
      viewBox: root.getAttribute('viewBox')
    }, scale, minSvgEdge);
    // 栅格化前改变矢量视口。无 viewBox 时补原始坐标系，图形随画布同步缩放。
    if (scale !== 1 || minSvgEdge > 0) root.setAttribute('viewBox', viewBox);
    root.setAttribute('width', width);
    root.setAttribute('height', height);
    if (root.style && (root.style.width || root.style.height || root.querySelector('style'))) {
      root.style.setProperty('width', width + 'px', 'important');
      root.style.setProperty('height', height + 'px', 'important');
    }
    if (!root.namespaceURI) root.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    return new Blob([new XMLSerializer().serializeToString(root)], {type: 'image/svg+xml'});
  }

  async function decode(file, svgScale = 1, minSvgEdge = 0) {
    const svg = isSVG(file);
    if (!svg && typeof createImageBitmap === 'function') {
      try {
        // 默认应用 EXIF 方向，并把动画固定在首帧。
        return await createImageBitmap(file);
      } catch {
        // 某些浏览器仅允许 HTMLImageElement 解码特定格式。
      }
    }
    const image = new Image();
    const url = URL.createObjectURL(svg ? await svgBlob(file, svgScale, minSvgEdge) : file);
    try {
      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = () => reject(new Error(isAVIF(file)
          ? '无法解码 AVIF，当前浏览器不支持该格式或文件已损坏'
          : '无法解码图片，请检查格式和文件内容'));
        image.src = url;
      });
      // 通过像素快照固定 GIF/动画 WebP 的默认帧，也避免 SVG 二次重绘差异。
      const snapshot = canvas(image.naturalWidth, image.naturalHeight);
      try {
        context(snapshot).drawImage(image, 0, 0, snapshot.width, snapshot.height);
        return snapshot;
      } catch (err) {
        dispose(snapshot);
        throw err;
      }
    } finally {
      image.onload = image.onerror = null;
      release(image);
      URL.revokeObjectURL(url);
    }
  }

  function thumbnail(source, maxEdge = 128) {
    const scale = Math.min(1, maxEdge / Math.max(source.width, source.height));
    const width = Math.max(1, Math.round(source.width * scale));
    const height = Math.max(1, Math.round(source.height * scale));
    checkSize(width, height);
    const c = htmlCanvas(width, height);
    try {
      context(c).drawImage(source, 0, 0, width, height);
      return c;
    } catch (err) {
      dispose(c);
      throw err;
    }
  }

  function geometry(source, s) {
    const sw = source.width, sh = source.height;
    let width = sw, height = sh;
    if (s.resize === 'percent' || s.resize === 'limit') {
      const scale = s.resize === 'percent' ? s.percent / 100 : Math.min(1, s.width / sw, s.height / sh);
      width = Math.max(1, Math.round(sw * scale));
      height = Math.max(1, Math.round(sh * scale));
    } else if (s.resize === 'cover' || s.resize === 'contain') {
      width = s.width;
      height = s.height;
      const scale = (s.resize === 'cover' ? Math.max : Math.min)(width / sw, height / sh);
      const dw = sw * scale, dh = sh * scale;
      return {width, height, dx: (width - dw) / 2, dy: (height - dh) / 2, dw, dh};
    }
    return {width, height, dx: 0, dy: 0, dw: width, dh: height};
  }

  // 定位时使用旋转后的外接矩形，使四个角的文字均不越界。
  function watermark(ctx, s, logo) {
    if (s.mark !== 'logo' && s.mark !== 'text') return;
    const {width: w, height: h} = ctx.canvas;
    let mw, mh, paint;
    if (s.mark === 'logo') {
      if (!logo) return;
      mw = w * s.logoScale / 100;
      mh = mw * logo.height / logo.width;
      paint = c => c.drawImage(logo, -mw / 2, -mh / 2, mw, mh);
    } else {
      if (!s.text || !s.text.trim()) return;
      const font = '600 ' + s.fontSize + 'px "Microsoft YaHei", "PingFang SC", sans-serif';
      ctx.font = font;
      const metrics = ctx.measureText(s.text);
      const left = metrics.actualBoundingBoxLeft, top = metrics.actualBoundingBoxAscent;
      mw = Math.max(1, left + metrics.actualBoundingBoxRight);
      mh = Math.max(1, top + metrics.actualBoundingBoxDescent);
      paint = c => {
        c.font = font;
        c.fillStyle = s.color;
        c.fillText(s.text, left - mw / 2, top - mh / 2);
      };
    }
    const angle = (s.angle || 0) * Math.PI / 180;
    const cos = Math.abs(Math.cos(angle)), sin = Math.abs(Math.sin(angle));
    const bw = mw * cos + mh * sin, bh = mw * sin + mh * cos;
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, (s.opacity ?? 100) / 100));
    if (s.position === 'tile') {
      // 只在密集平铺时创建小纹理。大水印直接绘制，避免生成超大纹理。
      const spanX = w * cos + h * sin, spanY = w * sin + h * cos;
      const stepX = Math.ceil(mw + Math.max(4, mw * 0.32, mh * 0.7));
      const stepY = Math.ceil(mh + Math.max(4, mh * 0.95));
      const nx = Math.ceil(spanX / (2 * stepX)), ny = Math.ceil(spanY / (2 * stepY));
      ctx.translate(w / 2, h / 2);
      ctx.rotate(angle);
      let pattern;
      if (nx * ny > 12 && stepX * stepY <= 2000000 && Math.max(stepX, stepY) <= 8192) {
        const cell = canvas(stepX, stepY);
        try {
          const cellCtx = context(cell);
          cellCtx.translate(stepX / 2, stepY / 2);
          paint(cellCtx);
          pattern = ctx.createPattern(cell, 'repeat');
        } finally {
          dispose(cell);
        }
      }
      if (pattern) {
        ctx.fillStyle = pattern;
        ctx.translate(-stepX / 2, -stepY / 2);
        ctx.fillRect((stepX - spanX) / 2 - 1, (stepY - spanY) / 2 - 1, spanX + 2, spanY + 2);
      } else {
        for (let row = -ny; row <= ny; row++) {
          for (let col = -nx; col <= nx; col++) {
            ctx.save();
            ctx.translate(col * stepX, row * stepY);
            paint(ctx);
            ctx.restore();
          }
        }
      }
    } else {
      const scale = Math.min(1, w / bw, h / bh);
      const pad = Math.min(Math.min(w, h) * 0.03, (w - bw * scale) / 2, (h - bh * scale) / 2);
      const x = pad + bw * scale / 2, y = pad + bh * scale / 2;
      const pos = s.position || 'br';
      ctx.translate(pos.endsWith('l') ? x : w - x, pos.startsWith('t') ? y : h - y);
      ctx.rotate(angle);
      ctx.scale(scale, scale);
      paint(ctx);
    }
    ctx.restore();
  }

  function fill(ctx, s) {
    if (s.format === 'jpeg' || s.format === 'bmp' || s.resize === 'contain') {
      ctx.fillStyle = s.bg || '#ffffff';
      ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    }
  }

  function transform(source, settings, logo) {
    const {width, height, dx, dy, dw, dh} = geometry(source, settings);
    const output = canvas(width, height);
    try {
      const ctx = context(output);
      fill(ctx, settings);
      ctx.drawImage(source, dx, dy, dw, dh);
      watermark(ctx, settings, logo);
      return output;
    } catch (err) {
      dispose(output);
      throw err;
    }
  }

  // 每个非末块都取完整的三字节组，避免中间出现 Base64 补位。
  // Blob 分块读取，旧浏览器的 btoa 回退也不把整个数组展开成函数参数。
  async function imageDataURL(input, mime = input.type, signal) {
    if (!['image/png','image/jpeg','image/webp','image/bmp','image/x-icon'].includes(mime)) {
      throw new Error('无法复制此图片格式');
    }
    const raw = input instanceof Uint8Array;
    const size = raw ? input.byteLength : input.size;
    const step = 3 * 65536;
    const parts = ['data:' + mime + ';base64,'];
    signal?.throwIfAborted();
    for (let offset = 0; offset < size; offset += step) {
      const bytes = raw ? input.subarray(offset, offset + step)
        : new Uint8Array(await input.slice(offset, offset + step).arrayBuffer());
      signal?.throwIfAborted();
      if (typeof bytes.toBase64 === 'function') {
        parts.push(bytes.toBase64());
      } else {
        let binary = '';
        for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
        parts.push(btoa(binary));
      }
    }
    return parts.join('');
  }

  Object.assign(api, {isSupportedFile, isAVIF, isSVG, svgDimensions, canvas, dispose, release, context, decode, thumbnail, transform, fill, imageDataURL});
})();
