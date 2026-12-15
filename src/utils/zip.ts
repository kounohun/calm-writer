export interface ZipFileEntry {
  /** Relative path inside the ZIP archive, using '/' separators */
  path: string;
  /** File contents (UTF-8 string or raw bytes) */
  content: string | Uint8Array;
  /** Optional modification timestamp in ms */
  modifiedAt?: number;
}

const textEncoder = new TextEncoder();

// Standard IEEE 802.3 CRC-32 lookup table
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let crc = i;
    for (let j = 0; j < 8; j += 1) {
      crc = (crc & 1) !== 0 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
    table[i] = crc >>> 0;
  }
  return table;
})();

export function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosDateTime(timestampMs: number): { dosTime: number; dosDate: number } {
  const d = new Date(timestampMs);
  const year = Math.max(1980, Math.min(2107, d.getFullYear()));
  const month = d.getMonth() + 1;
  const day = d.getDate();
  const hours = d.getHours();
  const minutes = d.getMinutes();
  const seconds = Math.floor(d.getSeconds() / 2);

  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

/**
 * Builds a standards-compliant uncompressed (STORE) ZIP archive in pure TypeScript.
 * Sets General Purpose Bit Flag bit 11 (0x0800) so UTF-8 Korean folder/file names
 * display cleanly across Windows Explorer, macOS Finder, and iPadOS Files.
 */
export function buildZipArchive(entries: ZipFileEntry[]): Uint8Array<ArrayBuffer> {
  const UTF8_FLAG = 0x0800;
  const prepared = entries.map((entry) => {
    const normalizedPath = entry.path.replace(/\\/g, '/').replace(/^\/+/, '');
    const nameBytes = textEncoder.encode(normalizedPath);
    const dataBytes =
      typeof entry.content === 'string' ? textEncoder.encode(entry.content) : entry.content;
    const crc = computeCrc32(dataBytes);
    const { dosTime, dosDate } = toDosDateTime(entry.modifiedAt ?? Date.now());
    return { nameBytes, dataBytes, crc, dosTime, dosDate };
  });

  let localTotalSize = 0;
  let centralTotalSize = 0;

  for (const item of prepared) {
    localTotalSize += 30 + item.nameBytes.length + item.dataBytes.length;
    centralTotalSize += 46 + item.nameBytes.length;
  }

  const totalSize = localTotalSize + centralTotalSize + 22;
  const buffer = new ArrayBuffer(totalSize);
  const out = new Uint8Array(buffer);
  const view = new DataView(buffer);

  const offsets: number[] = [];
  let offset = 0;

  // 1. Local file headers + file payloads
  for (const item of prepared) {
    offsets.push(offset);
    view.setUint32(offset, 0x04034b50, true); // Local file header signature
    view.setUint16(offset + 4, 20, true); // Version needed to extract (2.0)
    view.setUint16(offset + 6, UTF8_FLAG, true); // General purpose bit flag (UTF-8)
    view.setUint16(offset + 8, 0, true); // Compression method: 0 (STORE)
    view.setUint16(offset + 10, item.dosTime, true);
    view.setUint16(offset + 12, item.dosDate, true);
    view.setUint32(offset + 14, item.crc, true);
    view.setUint32(offset + 18, item.dataBytes.length, true);
    view.setUint32(offset + 22, item.dataBytes.length, true);
    view.setUint16(offset + 26, item.nameBytes.length, true);
    view.setUint16(offset + 28, 0, true); // Extra field length
    offset += 30;

    out.set(item.nameBytes, offset);
    offset += item.nameBytes.length;

    out.set(item.dataBytes, offset);
    offset += item.dataBytes.length;
  }

  // 2. Central directory headers
  const centralDirStart = offset;
  for (let i = 0; i < prepared.length; i += 1) {
    const item = prepared[i];
    view.setUint32(offset, 0x02014b50, true); // Central file header signature
    view.setUint16(offset + 4, 20, true); // Version made by
    view.setUint16(offset + 6, 20, true); // Version needed
    view.setUint16(offset + 8, UTF8_FLAG, true); // UTF-8 filename flag
    view.setUint16(offset + 10, 0, true); // Compression method: STORE
    view.setUint16(offset + 12, item.dosTime, true);
    view.setUint16(offset + 14, item.dosDate, true);
    view.setUint32(offset + 16, item.crc, true);
    view.setUint32(offset + 20, item.dataBytes.length, true);
    view.setUint32(offset + 24, item.dataBytes.length, true);
    view.setUint16(offset + 28, item.nameBytes.length, true);
    view.setUint16(offset + 30, 0, true); // Extra length
    view.setUint16(offset + 32, 0, true); // Comment length
    view.setUint16(offset + 34, 0, true); // Disk number start
    view.setUint16(offset + 36, 0, true); // Internal file attributes
    view.setUint32(offset + 38, 0, true); // External file attributes
    view.setUint32(offset + 42, offsets[i], true); // Relative offset of local header
    offset += 46;

    out.set(item.nameBytes, offset);
    offset += item.nameBytes.length;
  }

  // 3. End of central directory record
  view.setUint32(offset, 0x06054b50, true); // EOCD signature
  view.setUint16(offset + 4, 0, true); // Number of this disk
  view.setUint16(offset + 6, 0, true); // Disk where central directory starts
  view.setUint16(offset + 8, prepared.length, true); // Entries on this disk
  view.setUint16(offset + 10, prepared.length, true); // Total entries
  view.setUint32(offset + 12, centralTotalSize, true); // Size of central directory
  view.setUint32(offset + 16, centralDirStart, true); // Offset of start of central directory
  view.setUint16(offset + 20, 0, true); // ZIP file comment length

  return out;
}
