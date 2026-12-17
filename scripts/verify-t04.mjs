import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

// Verify the self-excluded manifest before trusting its paths or hashes.
// This module also runs on import so an invalid package stops source bundling.
const root = new URL("../fixtures/aleph-t04/", import.meta.url);
const manifestPin =
  "8adc0f6caea09e45c8fcdd42e239653e942227e306f688c780a18d441a6b7b41";
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const manifestBytes = readFileSync(new URL("asset-manifest.json", root));
if (sha256(manifestBytes) !== manifestPin) {
  throw new Error(
    "T04 asset-manifest.json SHA-256 mismatch. Restore the original package bytes.",
  );
}

const manifest = JSON.parse(manifestBytes.toString("utf8"));
const failures = [];
for (const file of manifest.files) {
  // Read all entries, including the adapter example, as raw bytes only.
  try {
    const bytes = readFileSync(new URL(file.path, root));
    const digest = sha256(bytes);
    if (bytes.length !== file.bytes || digest !== file.sha256) {
      failures.push(
        `${file.path} expected ${file.bytes} bytes and ${file.sha256}, got ${bytes.length} bytes and ${digest}`,
      );
    }
  } catch (error) {
    failures.push(`${file.path} ${error.code ?? "unreadable"}`);
  }
}
if (failures.length) {
  throw new Error(`T04 verification failed\n${failures.join("\n")}`);
}
console.log(
  `${manifest.package_id} · ${manifest.files.length} file sizes and SHA-256 hashes verified · manifest SHA-256 ${manifestPin}`,
);
