
/* Offline GPS reader for JPEG Exif and PNG eXIf. Other inputs return null. */
(function (root) {
  'use strict';

  const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
  const EXIF_HEADER = [69, 120, 105, 102, 0, 0];
  const MAX_PNG_EXIF = 4 * 1024 * 1024;
  const MAX_HEADERS = 1024;
  const JPEG_APP1 = 0xe1;
  const PNG_EXIF = 0x65584966; // eXIf
  const PNG_IEND = 0x49454e44; // IEND

  function startsWith(bytes, prefix, offset = 0) {
    return prefix.every((n, i) => bytes[offset + i] === n);
  }

  function readTiffGps(bytes) {
    const n = bytes.byteLength;
    if (n < 8) return null;

    const little = bytes[0] === 73 && bytes[1] === 73;
    const big = bytes[0] === 77 && bytes[1] === 77;
    if (!little && !big) return null;
    const tiff = new DataView(bytes.buffer, bytes.byteOffset, n);
    const u16 = (i) => tiff.getUint16(i, little);
    const u32 = (i) => tiff.getUint32(i, little);
    const contains = (i, count) => i >= 0 && i <= n - count;
    if (u16(2) !== 42) return null;

    function readDirectory(offset, ids) {
      if (offset < 8 || !contains(offset, 2)) return null;
      const count = u16(offset);
      if (!contains(offset, 2 + 12 * count + 4)) return null;
      const entries = {};
      for (let i = 0; i < count; i++) {
        const o = offset + 2 + 12 * i;
        const id = u16(o);
        if (ids.includes(id)) {
          if (entries[id]) return null; // An ambiguous coordinate is not usable.
          entries[id] = {type: u16(o + 2), count: u32(o + 4), valueAt: o + 8};
        }
      }
      return entries;
    }

    const ifd = readDirectory(u32(4), [0x8825]);
    const p = ifd && ifd[0x8825];
    if (!p || (p.type !== 4 && p.type !== 13) || p.count !== 1) return null;
    const gps = readDirectory(u32(p.valueAt), [1, 2, 3, 4]);
    if (!gps) return null;

    function direction(entry, positive, negative) {
      if (!entry || entry.type !== 2 || entry.count !== 2 || bytes[entry.valueAt + 1] !== 0) return null;
      const direction = String.fromCharCode(bytes[entry.valueAt]);
      return direction === positive ? 1 : direction === negative ? -1 : null;
    }

    function angle(entry, max) {
      if (!entry || entry.type !== 5 || entry.count !== 3) return null;
      const offset = u32(entry.valueAt);
      if (offset < 8 || !contains(offset, 24)) return null;
      const values = [];
      for (let i = 0; i < 24; i += 8) {
        const denominator = u32(offset + i + 4);
        if (!denominator) return null;
        values.push(u32(offset + i) / denominator);
      }
      const [degrees, minutes, seconds] = values;
      if (degrees > max || minutes >= 60 || seconds >= 60) return null;
      const value = degrees + minutes / 60 + seconds / 3600;
      return value <= max ? value : null;
    }

    const ns = direction(gps[1], 'N', 'S');
    const ew = direction(gps[3], 'E', 'W');
    const latitude = angle(gps[2], 90);
    const longitude = angle(gps[4], 180);
    if (ns === null || ew === null || latitude === null || longitude === null) return null;
    return {lat: latitude === 0 ? 0 : ns * latitude, lon: longitude === 0 ? 0 : ew * longitude, source: 'EXIF GPS'};
  }

  async function readJpeg(read, length) {
    let offset = 2;
    for (let segments = 0; segments < MAX_HEADERS && offset <= length - 2; segments++) {
      const header = await read(offset, 10);
      if (header[0] !== 0xff) return null;
      const marker = header[1];
      if (marker === 0xff) { offset++; continue; } // Marker padding.
      if (marker === 0 || marker === 0xda || marker === 0xd9) return null;
      if (marker === 1 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue; }
      if (header.length < 4) return null;
      const size = (header[2] << 8) | header[3];
      const next = offset + 2 + size;
      if (size < 2 || next > length) return null;
      if (marker === JPEG_APP1 && size >= 16 && startsWith(header, EXIF_HEADER, 4)) {
        const gps = readTiffGps(await read(offset + 10, size - 8));
        if (gps) return gps;
      }
      offset = next;
    }
    return null;
  }

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (const b of bytes) {
      crc ^= b;
      for (let bit = 0; bit < 8; bit++) {
        crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
      }
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  async function readPng(read, length) {
    let offset = 8;
    for (let chunks = 0; chunks < MAX_HEADERS && offset <= length - 12; chunks++) {
      const header = await read(offset, 8);
      const chunk = new DataView(header.buffer, header.byteOffset, header.byteLength);
      const size = chunk.getUint32(0);
      const type = chunk.getUint32(4);
      const next = offset + 12 + size;
      if (next > length || type === PNG_IEND) return null;
      if (type === PNG_EXIF && size >= 8 && size <= MAX_PNG_EXIF) {
        const block = await read(offset + 4, size + 8);
        const expectedCrc = new DataView(block.buffer, block.byteOffset, block.byteLength).getUint32(size + 4);
        if (expectedCrc === crc32(block.subarray(0, size + 4))) {
          const gps = readTiffGps(block.subarray(4, size + 4));
          if (gps) return gps;
        }
      }
      offset = next;
    }
    return null;
  }

  async function snowPhotoGPS(file) {
    if (!file || !Number.isSafeInteger(file.size) || file.size < 8 || typeof file.slice !== 'function') return null;
    const read = async (offset, count) => new Uint8Array(await file.slice(offset, offset + count).arrayBuffer());
    try {
      const header = await read(0, 8);
      if (header[0] === 0xff && header[1] === 0xd8) return await readJpeg(read, file.size);
      if (startsWith(header, PNG_SIGNATURE)) return await readPng(read, file.size);
      return null;
    } catch (_) {
      return null;
    }
  }

  root.snowPhotoGPS = snowPhotoGPS;
  if (typeof module !== 'undefined' && module.exports) module.exports = snowPhotoGPS;
})(globalThis);

