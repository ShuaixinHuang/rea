import {
  chromiumPakEncodings,
  type ChromiumPakEntryMetadata,
  type ChromiumPakMetadata,
} from "./formatMetadata/chromiumPakMetadata.js";
import { malformedInput, truncatedInput } from "./parseFailure.js";

export const CHROMIUM_PAK_FORMAT = "chromium-pak";
export const CHROMIUM_PAK_HEADER_BYTES = 12;
const RESOURCE_BYTES = 6;
const ALIAS_BYTES = 4;
const MAX_STORED_OFFSET = 0xffff_ffff;

// Chromium's v5 writer stores encoding in a zero-padded word. The resource
// index includes a final sentinel whose offset terminates the last resource.
const header = (bytes: Buffer) => {
  if (bytes.length < CHROMIUM_PAK_HEADER_BYTES || bytes.readUInt32LE(0) !== 5)
    return undefined;
  const encoding = chromiumPakEncodings[bytes.readUInt32LE(4)];
  if (encoding === undefined) return undefined;
  const resourceCount = bytes.readUInt16LE(8);
  const aliasCount = bytes.readUInt16LE(10);
  const aliasOffset = (resourceCount + 1) * RESOURCE_BYTES;
  return {
    encoding,
    resourceCount,
    aliasCount,
    aliasOffset,
    indexBytes:
      CHROMIUM_PAK_HEADER_BYTES + aliasOffset + aliasCount * ALIAS_BYTES,
  };
};

const resourceAt = (bytes: Buffer, index: number) => {
  const position = index * RESOURCE_BYTES;
  return {
    id: bytes.readUInt16LE(position),
    offset: bytes.readUInt32LE(position + 2),
  };
};

/** The writer's padded header and first stored offset identify a candidate. */
export const hasChromiumPakV5Layout = (
  prefix: Buffer,
  fileSize: number,
): boolean => {
  const layout = header(prefix);
  if (
    layout === undefined ||
    prefix.length < CHROMIUM_PAK_HEADER_BYTES + RESOURCE_BYTES ||
    layout.indexBytes > fileSize ||
    fileSize > MAX_STORED_OFFSET ||
    resourceAt(prefix.subarray(CHROMIUM_PAK_HEADER_BYTES), 0).offset !==
      layout.indexBytes
  )
    return false;
  const tables = prefix.subarray(CHROMIUM_PAK_HEADER_BYTES);
  if (layout.aliasOffset > tables.length) return true;
  const sentinel = resourceAt(tables, layout.resourceCount);
  return sentinel.id === 0 && sentinel.offset === fileSize;
};

const truncated = (fileSize: number, requiredBytes: number) =>
  truncatedInput(
    CHROMIUM_PAK_FORMAT,
    "Chromium DataPack ends before its declared extent.",
    {
      offset: fileSize,
      extent: { availableBytes: fileSize, requiredBytes },
    },
  );
const malformed = (message: string) =>
  malformedInput(CHROMIUM_PAK_FORMAT, message);

/** Exact table extent from the v5 header, bounded by its two 16-bit counts. */
export const readChromiumPakV5Header = (bytes: Buffer, fileSize: number) => {
  if (bytes.length < CHROMIUM_PAK_HEADER_BYTES)
    throw truncated(fileSize, CHROMIUM_PAK_HEADER_BYTES);
  const layout = header(bytes);
  if (layout === undefined || fileSize > MAX_STORED_OFFSET)
    throw malformed("Invalid Chromium DataPack v5 header.");
  if (layout.indexBytes > fileSize)
    throw truncated(fileSize, layout.indexBytes);
  return layout;
};

type Region = {
  path: string;
  offset: number;
  length: number;
  metadata: ChromiumPakEntryMetadata;
};

const region = (
  id: number,
  offset: number,
  length: number,
  aliasOf: number | null,
): Region => ({
  path: String(id),
  offset,
  length,
  metadata: {
    kind: "chromium-pak-resource",
    resource_id: id,
    stored_offset: offset,
    alias_of: aliasOf,
  },
});

/** Validate the complete index before exposing any resource or alias range. */
export const parseChromiumPakV5Index = (
  bytes: Buffer,
  fileSize: number,
  {
    encoding,
    resourceCount,
    aliasCount,
    aliasOffset,
    indexBytes,
  }: ReturnType<typeof readChromiumPakV5Header>,
): { metadata: ChromiumPakMetadata; entries: readonly Region[] } => {
  if (bytes.length < indexBytes - CHROMIUM_PAK_HEADER_BYTES)
    throw truncated(bytes.length + CHROMIUM_PAK_HEADER_BYTES, indexBytes);
  let resource = resourceAt(bytes, 0);
  if (resource.offset !== indexBytes)
    throw malformed(
      "Chromium DataPack payload does not start after its tables.",
    );
  const entries: Region[] = [];
  const ids = new Set<number>();
  for (let index = 0; index < resourceCount; index++) {
    const next = resourceAt(bytes, index + 1);
    if (next.offset > fileSize) throw truncated(fileSize, next.offset);
    if (
      next.offset < resource.offset ||
      (index + 1 < resourceCount && next.id <= resource.id)
    )
      throw malformed(
        "Chromium DataPack resource IDs or offsets are out of order.",
      );
    ids.add(resource.id);
    entries.push(
      region(resource.id, resource.offset, next.offset - resource.offset, null),
    );
    resource = next;
  }
  if (resource.id !== 0 || resource.offset !== fileSize)
    throw malformed(
      "Chromium DataPack sentinel does not match the file extent.",
    );
  let previousAlias = -1;
  for (let index = 0; index < aliasCount; index++) {
    const position = aliasOffset + index * ALIAS_BYTES;
    const id = bytes.readUInt16LE(position);
    const target = bytes.readUInt16LE(position + 2);
    if (id <= previousAlias || ids.has(id) || target >= resourceCount)
      throw malformed(
        "Chromium DataPack alias does not name a unique ID and valid resource.",
      );
    const member = entries[target]!;
    entries.push(
      region(id, member.offset, member.length, member.metadata.resource_id),
    );
    previousAlias = id;
  }
  return {
    metadata: {
      kind: CHROMIUM_PAK_FORMAT,
      version: 5,
      encoding,
      resource_count: resourceCount,
      alias_count: aliasCount,
    },
    entries,
  };
};
