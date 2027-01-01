export interface ZipEntry {
  name: string;
  data: Uint8Array;
  date?: Date;
}

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i += 1) {
  let c = i;
  for (let j = 0; j < 8; j += 1) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosTimeDate(date: Date): {dosTime: number; dosDate: number} {
  const year = Math.min(2107, Math.max(1980, date.getFullYear()));
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);

  const dosTime = (hours << 11) | (minutes << 5) | seconds;
  const dosDate = ((year - 1980) << 9) | (month << 5) | day;
  return {dosTime, dosDate};
}

/**
 * Create a standard PKZIP archive (STORE method, CRC-32, UTF-8 names) with
 * zero runtime dependencies.
 */
export function buildZip(entries: ReadonlyArray<ZipEntry>): Uint8Array {
  const encoder = new TextEncoder();
  const now = new Date();

  interface PreparedEntry {
    nameBytes: Uint8Array;
    data: Uint8Array;
    crc: number;
    dosTime: number;
    dosDate: number;
    localHeaderOffset: number;
  }

  const prepared: PreparedEntry[] = [];
  let offset = 0;

  for (const entry of entries) {
    const cleanName = entry.name.replace(/^\/+/, "");
    const nameBytes = encoder.encode(cleanName);
    const {dosTime, dosDate} = toDosTimeDate(entry.date ?? now);
    prepared.push({
      nameBytes,
      data: entry.data,
      crc: crc32(entry.data),
      dosTime,
      dosDate,
      localHeaderOffset: offset
    });
    offset += 30 + nameBytes.length + entry.data.length;
  }

  const centralDirStart = offset;
  let centralDirSize = 0;
  for (const p of prepared) {
    centralDirSize += 46 + p.nameBytes.length;
  }

  const totalSize = centralDirStart + centralDirSize + 22;
  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);

  // Local file headers + file data
  for (const p of prepared) {
    let pos = p.localHeaderOffset;
    view.setUint32(pos, 0x04034b50, true); // Local file header signature
    view.setUint16(pos + 4, 20, true); // Version needed to extract (2.0)
    view.setUint16(pos + 6, 0x0800, true); // UTF-8 filename flag
    view.setUint16(pos + 8, 0, true); // Compression method: STORE
    view.setUint16(pos + 10, p.dosTime, true);
    view.setUint16(pos + 12, p.dosDate, true);
    view.setUint32(pos + 14, p.crc, true);
    view.setUint32(pos + 18, p.data.length, true); // Compressed size
    view.setUint32(pos + 22, p.data.length, true); // Uncompressed size
    view.setUint16(pos + 26, p.nameBytes.length, true);
    view.setUint16(pos + 28, 0, true); // Extra field length
    pos += 30;
    out.set(p.nameBytes, pos);
    pos += p.nameBytes.length;
    out.set(p.data, pos);
  }

  // Central directory headers
  let cdPos = centralDirStart;
  for (const p of prepared) {
    view.setUint32(cdPos, 0x02014b50, true); // Central directory signature
    view.setUint16(cdPos + 4, 20, true); // Version made by
    view.setUint16(cdPos + 6, 20, true); // Version needed to extract
    view.setUint16(cdPos + 8, 0x0800, true); // UTF-8 filename flag
    view.setUint16(cdPos + 10, 0, true); // Compression method: STORE
    view.setUint16(cdPos + 12, p.dosTime, true);
    view.setUint16(cdPos + 14, p.dosDate, true);
    view.setUint32(cdPos + 16, p.crc, true);
    view.setUint32(cdPos + 20, p.data.length, true);
    view.setUint32(cdPos + 24, p.data.length, true);
    view.setUint16(cdPos + 28, p.nameBytes.length, true);
    view.setUint16(cdPos + 30, 0, true); // Extra length
    view.setUint16(cdPos + 32, 0, true); // Comment length
    view.setUint16(cdPos + 34, 0, true); // Disk number
    view.setUint16(cdPos + 36, 0, true); // Internal attrs
    view.setUint32(cdPos + 38, 0, true); // External attrs
    view.setUint32(cdPos + 42, p.localHeaderOffset, true);
    cdPos += 46;
    out.set(p.nameBytes, cdPos);
    cdPos += p.nameBytes.length;
  }

  // End of central directory record
  view.setUint32(cdPos, 0x06054b50, true);
  view.setUint16(cdPos + 4, 0, true);
  view.setUint16(cdPos + 6, 0, true);
  view.setUint16(cdPos + 8, prepared.length, true);
  view.setUint16(cdPos + 10, prepared.length, true);
  view.setUint32(cdPos + 12, centralDirSize, true);
  view.setUint32(cdPos + 16, centralDirStart, true);
  view.setUint16(cdPos + 20, 0, true);

  return out;
}
