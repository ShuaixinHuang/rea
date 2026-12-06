import { expect, it } from "vitest";
import { parseBinaryTarget } from "../application/BinaryTargetResolver.js";
import { readArtifactEntries } from "../../tests/fixtures/artifactEntries.js";
import { inventoryArtifact } from "../../tests/fixtures/artifactInventory.js";
import { createTestTempFile } from "../../tests/fixtures/temporaryDirectory.js";
import { ChromiumPakArtifactReader } from "./ChromiumPakArtifactReader.js";

const pack = (): Buffer => {
  const bytes = Buffer.alloc(37);
  bytes.writeUInt32LE(5, 0);
  bytes.writeUInt32LE(1, 4);
  bytes.writeUInt16LE(2, 8);
  bytes.writeUInt16LE(1, 10);
  for (const [index, [id, offset]] of [
    [10, 34],
    [20, 37],
    [0, 37],
  ].entries()) {
    bytes.writeUInt16LE(id!, 12 + index * 6);
    bytes.writeUInt32LE(offset!, 14 + index * 6);
  }
  bytes.writeUInt16LE(30, 30);
  bytes.write("abc", 34);
  return bytes;
};

const write = (bytes: Buffer, name = "resources.pak") =>
  createTestTempFile("rea-chromium-pak-", name, bytes);

it("inventories v5 resource and alias ranges from content, independent of the file name", async () => {
  const path = await write(pack(), "resources.dat");
  expect(await parseBinaryTarget(path)).toMatchObject({
    ok: true,
    value: { kind: "archive", format: "chromium-pak" },
  });
  const inventory = await inventoryArtifact(path);
  expect(inventory.manifest.root_format).toBe("chromium-pak");
  expect(inventory.coverage.status).toBe("complete");
  expect(
    inventory.occurrences.find((row) => row.logical_path === ".")
      ?.format_metadata,
  ).toEqual({
    kind: "chromium-pak",
    version: 5,
    encoding: "utf8",
    resource_count: 2,
    alias_count: 1,
  });
  expect(
    inventory.occurrences.filter((row) => row.logical_path !== "."),
  ).toMatchObject([
    {
      logical_path: "10",
      declared_size: 3,
      format_metadata: { resource_id: 10, stored_offset: 34, alias_of: null },
    },
    {
      logical_path: "20",
      declared_size: 0,
      format_metadata: { resource_id: 20, stored_offset: 37, alias_of: null },
    },
    {
      logical_path: "30",
      declared_size: 3,
      format_metadata: { resource_id: 30, stored_offset: 34, alias_of: 10 },
    },
  ]);
});

it("leaves a non-DataPack .pak outside DataPack recognition", async () => {
  const bytes = pack();
  bytes.writeUInt32LE(33, 14);
  expect(await parseBinaryTarget(await write(bytes))).toMatchObject({
    ok: false,
    error: { constraint: "file_format_rejected" },
  });
});

it.each([
  ["an unknown alias target", 32, 2],
  ["a duplicate resource ID", 18, 10],
] as const)(
  "refuses %s before publishing a resource inventory",
  async (_label, position, value) => {
    const bytes = pack();
    bytes.writeUInt16LE(value, position);
    await expect(
      readArtifactEntries(new ChromiumPakArtifactReader(await write(bytes))),
    ).rejects.toMatchObject({
      parseFailure: { kind: "malformed", format: "chromium-pak" },
    });
  },
);

it("charges aliases as separate logical members", async () => {
  await expect(
    readArtifactEntries(
      new ChromiumPakArtifactReader(await write(pack()), undefined, 5),
    ),
  ).rejects.toMatchObject({
    reason: "limit",
    readerLimit: {
      parameter: "artifact_limits.expanded_bytes",
      effective_value: 5,
      required_value: 6,
    },
  });
});
