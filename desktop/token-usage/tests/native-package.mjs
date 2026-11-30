import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const packages = {
  "darwin-arm64": "@tokscale/cli-darwin-arm64",
  "linux-x64": "@tokscale/cli-linux-x64-gnu",
  "win32-x64": "@tokscale/cli-win32-x64-msvc",
};

// Tests load the collector from the Tauri package so every host uses the same pinned binary.
export function nativeExecutable() {
  const platform = `${process.platform}-${process.arch}`;
  const platformPackage = packages[platform];
  if (!platformPackage) throw new Error(`Unsupported test platform: ${platform}`);
  const nativeRequire = createRequire(
    new URL("../../token-usage-tauri/package.json", import.meta.url),
  );
  return join(
    dirname(nativeRequire.resolve(platformPackage)),
    process.platform === "win32" ? "tokscale.exe" : "tokscale",
  );
}