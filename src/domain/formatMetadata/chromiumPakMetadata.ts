import { z } from "zod";
import { uint16, uint32 } from "./primitives.js";

export const chromiumPakEncodings = ["binary", "utf8", "utf16"] as const;

export const chromiumPakMetadataSchema = z.strictObject({
  kind: z.literal("chromium-pak"),
  version: z.literal(5),
  encoding: z.enum(chromiumPakEncodings),
  resource_count: uint16,
  alias_count: uint16,
});
export type ChromiumPakMetadata = z.output<typeof chromiumPakMetadataSchema>;

export const chromiumPakEntryMetadataSchema = z.strictObject({
  kind: z.literal("chromium-pak-resource"),
  resource_id: uint16,
  stored_offset: uint32,
  alias_of: uint16.nullable(),
});
export type ChromiumPakEntryMetadata = z.output<
  typeof chromiumPakEntryMetadataSchema
>;
