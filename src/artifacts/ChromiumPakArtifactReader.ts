import { artifactExpansionBudgetBytes } from "../domain/artifactExpansionBudget.js";
import {
  CHROMIUM_PAK_FORMAT,
  CHROMIUM_PAK_HEADER_BYTES,
  parseChromiumPakV5Index,
  readChromiumPakV5Header,
} from "../domain/chromiumPak.js";
import type { ChromiumPakMetadata } from "../domain/formatMetadata/chromiumPakMetadata.js";
import { ParseFailureError } from "../domain/parseFailure.js";
import type { StableRegularFileDescriptor } from "../filesystem/RegularFile.js";
import {
  artifactParseFailure,
  artifactReaderLimitFailure,
} from "../resources/index.js";
import { createExactArtifactRead } from "./ArtifactFileRange.js";
import {
  PositionalArtifactReader,
  positionalRegionEntry,
  type PositionalArtifactEntries,
} from "./PositionalArtifactReader.js";

/** Inventory the DataPack's member ranges through the admitted carrier. */
export class ChromiumPakArtifactReader extends PositionalArtifactReader<ChromiumPakMetadata> {
  override readonly format = CHROMIUM_PAK_FORMAT;

  constructor(
    path: string,
    admitted?: StableRegularFileDescriptor,
    private readonly expandedBytes?: number,
  ) {
    super(path, "Chromium DataPack", admitted);
  }

  formatMetadata(): ChromiumPakMetadata | undefined {
    return this.snapshotMetadata(structuredClone);
  }

  protected override async prepareEntries(
    signal?: AbortSignal,
  ): Promise<PositionalArtifactEntries<ChromiumPakMetadata>> {
    const { handle, initial } = await this.verifyCarrier(signal);
    const read = createExactArtifactRead(
      this.format,
      handle,
      initial.size,
      signal,
    );
    try {
      const header = readChromiumPakV5Header(
        await read(0, Math.min(initial.size, CHROMIUM_PAK_HEADER_BYTES)),
        initial.size,
      );
      const pack = parseChromiumPakV5Index(
        await read(
          CHROMIUM_PAK_HEADER_BYTES,
          header.indexBytes - CHROMIUM_PAK_HEADER_BYTES,
        ),
        initial.size,
        header,
      );
      this.assertOpen(signal);
      const budget =
        this.expandedBytes ?? artifactExpansionBudgetBytes(initial.size);
      // Each alias is a separate logical member and can cause a separate read.
      const total = pack.entries.reduce(
        (bytes, entry) => bytes + entry.length,
        0,
      );
      if (total > budget)
        throw artifactReaderLimitFailure(
          "artifact_limits.expanded_bytes",
          budget,
          "bytes",
          total,
          "memory",
        );
      return {
        entries: pack.entries.map((entry) =>
          positionalRegionEntry(entry, this.format, entry.metadata),
        ),
        coverage: { status: "complete", limitations: [] },
        formatMetadata: pack.metadata,
      };
    } catch (cause: unknown) {
      if (cause instanceof ParseFailureError)
        throw artifactParseFailure(cause, signal);
      throw cause;
    }
  }
}
