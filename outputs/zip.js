// ZIP32，Store（方法 0）。保留 Blob 引用，仅逐块读入原文件计算 CRC。
(() => {
  'use strict';
  const IF = globalThis.IF = globalThis.IF || {};
  const utf8 = new TextEncoder();
  const table = Uint32Array.from({ length: 256 }, (_, c) => {
    for (let n = 0; n < 8; n++) c = (c >>> 1) ^ ((c & 1) ? 0xedb88320 : 0);
    return c;
  });

  async function crc32(blob) {
    let crc = 0xffffffff;
    const chunk = 1024 * 1024;
    for (let pos = 0; pos < blob.size; pos += chunk) {
      const data = new Uint8Array(await blob.slice(pos, pos + chunk).arrayBuffer());
      for (let i = 0; i < data.length; i++) crc = (crc >>> 8) ^ table[(crc ^ data[i]) & 255];
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  // Windows 会把设备名后的扩展名、空格忽略。与应用的单文件命名共用此判断。
  function isReservedName(filename) {
    const stem = filename.split('.', 1)[0].trim();
    return /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³])$/i.test(stem);
  }

  function pathKeys(name) {
    const parts = typeof name === 'string' ? name.split('/') : [];
    // ZIP 目录只用正斜杠分隔。空段还涵盖开头、结尾和重复的斜杠。
    if (!parts.length || parts.some(part => !part || part.trim() !== part || part.endsWith('.') ||
        /[\\:*?"<>|\x00-\x1f\x7f-\x9f\ud800-\udfff]/u.test(part) || isReservedName(part))) {
      throw new Error('ZIP 路径无效，请使用相对路径并检查文件名');
    }
    return parts.map(part => part.normalize('NFC').toLowerCase());
  }

  // Map 表示目录，true 表示文件。避免同名覆盖或把已有文件当作父目录。
  function recordPath(dir, keys) {
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i], last = i === keys.length - 1;
      const existing = dir.get(key);
      if (existing === true || (last && existing)) throw new Error('ZIP 路径重复或与已有目录冲突');
      if (!existing) dir.set(key, last ? true : new Map());
      dir = dir.get(key);
    }
  }

  class ZipWriter {
    constructor() {
      this.files = [];
      this.directory = [];
      this.offset = 0;
      this.dirSize = 0;
      this.busy = false;
      this.paths = new Map();
    }

    async add(name, blob) {
      if (this.busy) throw new Error('请等待上一项打包完成');
      const keys = pathKeys(name);
      const filename = utf8.encode(name);
      const localSize = 30 + filename.length;
      const centralSize = 46 + filename.length;
      const total = this.offset + this.dirSize + localSize + centralSize + blob.size + 22;
      if (filename.length > 0xffff) throw new Error('ZIP 文件名过长');
      if (this.directory.length >= 65534 || total >= 0xffffffff) {
        throw new Error('超过 ZIP32 容量，请分批导出或直接写入文件夹');
      }
      this.busy = true;
      try {
        const now = new Date();
        const year = Math.min(2107, Math.max(1980, now.getFullYear()));
        const date = ((year - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
        const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
        const local = new Uint8Array(localSize);
        const h = new DataView(local.buffer);
        h.setUint32(0, 0x04034b50, true);
        h.setUint16(4, 20, true);
        h.setUint16(6, 0x0800, true); // 文件名为 UTF-8
        h.setUint16(10, time, true);
        h.setUint16(12, date, true);
        h.setUint32(14, await crc32(blob), true);
        h.setUint32(18, blob.size, true);
        h.setUint32(22, blob.size, true);
        h.setUint16(26, filename.length, true);
        local.set(filename, 30);

        const entry = new Uint8Array(centralSize);
        const c = new DataView(entry.buffer);
        c.setUint32(0, 0x02014b50, true);
        c.setUint16(4, 20, true);
        entry.set(local.subarray(4, 30), 6); // 复用本地头中的版本、日期、CRC、长度
        c.setUint32(42, this.offset, true);
        entry.set(filename, 46);
        recordPath(this.paths, keys);
        this.files.push(local, blob);
        this.directory.push(entry);
        this.offset += localSize + blob.size;
        this.dirSize += centralSize;
      } finally {
        this.busy = false;
      }
    }

    finish() {
      if (this.busy) throw new Error('请等待打包完成');
      const end = new DataView(new ArrayBuffer(22));
      end.setUint32(0, 0x06054b50, true);
      end.setUint16(8, this.directory.length, true);
      end.setUint16(10, this.directory.length, true);
      end.setUint32(12, this.dirSize, true);
      end.setUint32(16, this.offset, true);
      return new Blob([...this.files, ...this.directory, end], { type: 'application/zip' });
    }
  }

  Object.assign(IF, { ZipWriter, isReservedName });
})();
