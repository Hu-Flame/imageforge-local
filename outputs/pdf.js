// PDF 1.4。每页一个 JPEG XObject，图片二进制从始至终不经过字符串。
(() => {
  'use strict';
  const IF = globalThis.IF = globalThis.IF || {};
  const utf8 = new TextEncoder();
  const pt = mm => mm * 72 / 25.4;
  const number = value => String(Number(value.toFixed(6)));
  const margins = { none: 0, narrow: 10, normal: 20 };

  // 接收 Canvas 生成的 JPEG。按段长跳过 APP/注释等段，核对帧头，避免错用原图尺寸。
  function validFrame(jpeg, width, height) {
    if (!(jpeg instanceof Uint8Array)) return false;
    const end = jpeg.length - 2;
    const word = i => (jpeg[i] << 8) | jpeg[i + 1];
    if (word(0) !== 0xffd8 || word(end) !== 0xffd9) return false;
    let p = 2, found = false;
    while (p + 4 <= end && jpeg[p++] === 0xff) {
      while (jpeg[p] === 0xff) p++;
      const marker = jpeg[p++], length = word(p);
      if (length < 2 || p + length > end) break;
      if (marker === 0xda) return found && p + length < end; // SOS 后是压缩数据
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        if (length !== 17 || jpeg[p + 2] !== 8 || jpeg[p + 7] !== 3 ||
            word(p + 3) !== height || word(p + 5) !== width) return false;
        found = true;
      }
      p += length;
    }
    return false;
  }

  function place(width, height, layout, margin) {
    let w, h, scale;
    if (layout === 'auto') {
      scale = Math.min(1, 14400 / Math.max(width, height));
      w = Math.max(3, width * scale);
      h = Math.max(3, height * scale);
    } else {
      w = pt(layout === 'portrait' ? 210 : 297);
      h = pt(layout === 'portrait' ? 297 : 210);
      const inset = pt(margins[margin]);
      scale = Math.min((w - 2 * inset) / width, (h - 2 * inset) / height);
    }
    const dw = width * scale, dh = height * scale;
    return {
      box: [0, 0, w, h].map(number).join(' '),
      matrix: [dw, 0, 0, dh, (w - dw) / 2, (h - dh) / 2].map(number).join(' ')
    };
  }

  // PDF 1.4 的 XML 元数据流使用 UTF-8。只写调用方显式传入的标题，不从图片或路径推断。
  function titlePacket(title) {
    if (typeof title !== 'string' || /[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]/u.test(title)) {
      throw new Error('PDF 标题含有无效的 XML 字符');
    }
    if (!title) return null;
    const text = title.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r/g, '&#13;');
    return utf8.encode([
      '<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>',
      '<x:xmpmeta xmlns:x="adobe:ns:meta/">',
      '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
      '<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">',
      '<dc:title><rdf:Alt><rdf:li xml:lang="x-default">' + text + '</rdf:li></rdf:Alt></dc:title>',
      '</rdf:Description></rdf:RDF></x:xmpmeta>',
      '<?xpacket end="r"?>'
    ].join('\n'));
  }

  function assemble(pages, metadata) {
    if (!pages.length) throw new Error('请至少添加一张图片再导出 PDF');
    const parts = [], offsets = [0];
    let length = 0;
    function append(bytes) {
      if (typeof bytes === 'string') bytes = utf8.encode(bytes);
      parts.push(bytes);
      length += bytes.byteLength;
      if (length > 9999999999) throw new Error('PDF 超过 10 位偏移量限制，请分批导出');
    }
    function object(dictionary, stream) {
      const id = offsets.length;
      offsets.push(length);
      append(id + ' 0 obj\n<< ' + dictionary);
      if (stream) {
        append(' /Length ' + stream.byteLength + ' >>\nstream\n');
        append(stream);
        append('\nendstream');
      } else append(' >>');
      append('\nendobj\n');
    }

    append('%PDF-1.4\n');
    append(Uint8Array.of(37, 0xe2, 0xe3, 0xcf, 0xd3, 10)); // 非 ASCII 二进制注释
    object('/Type /Catalog /Pages 2 0 R' + (metadata ? ' /Metadata 3 0 R' : ''));
    const firstPage = metadata ? 4 : 3;
    const kids = pages.map((_, i) => (firstPage + 3 * i) + ' 0 R').join(' ');
    object('/Type /Pages /Count ' + pages.length + ' /Kids [' + kids + ']');
    if (metadata) object('/Type /Metadata /Subtype /XML', metadata);
    for (const { jpeg, width, height, box, matrix } of pages) {
      const id = offsets.length;
      object('/Type /Page /Parent 2 0 R /MediaBox [' + box + '] ' +
        '/Resources << /XObject << /Im0 ' + (id + 1) + ' 0 R >> >> /Contents ' + (id + 2) + ' 0 R');
      object('/Type /XObject /Subtype /Image /Width ' + width + ' /Height ' + height +
        ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode', jpeg);
      object('', utf8.encode('q\n' + matrix + ' cm\n/Im0 Do\nQ'));
    }

    const xref = length;
    append('xref\n0 ' + offsets.length + '\n0000000000 65535 f \n');
    for (let i = 1; i < offsets.length; i++) {
      append(String(offsets[i]).padStart(10, '0') + ' 00000 n \n');
    }
    append('trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF');
    return { parts, length };
  }

  class PdfWriter {
    constructor({ layout = 'auto', margin = 'none', title = '' } = {}) {
      if (!['auto', 'portrait', 'landscape'].includes(layout) || !Object.keys(margins).includes(margin)) {
        throw new Error('PDF 页面方向或边距无效');
      }
      this.layout = layout;
      this.margin = margin;
      this.metadata = titlePacket(title);
      this.pages = [];
    }

    add(jpeg, width, height) {
      if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1 ||
          !validFrame(jpeg, width, height)) {
        throw new Error('PDF 需要与指定宽高一致的 8 位三通道 JPEG 图片');
      }
      const placement = place(width, height, this.layout, this.margin);
      // 只保存压缩数据快照，允许调用方释放或复用输入缓冲区。
      this.pages.push({ jpeg: new Uint8Array(jpeg), width, height, ...placement });
      return this;
    }

    // 浏览器下载时直接传入分片，避免再分配一个完整 PDF 大小的 JS 数组。
    blob() {
      return new Blob(assemble(this.pages, this.metadata).parts, { type: 'application/pdf' });
    }

    finish() {
      const { parts, length } = assemble(this.pages, this.metadata);
      const bytes = new Uint8Array(length);
      let pos = 0;
      for (const part of parts) {
        bytes.set(part, pos);
        pos += part.byteLength;
      }
      return bytes;
    }
  }

  IF.PdfWriter = PdfWriter;
})();
