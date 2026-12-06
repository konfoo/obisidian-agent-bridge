// Bundles the demo MCP App into a text file that the demo server serves as a
// UI resource. The bundle is a build artifact and is not committed.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { builtinModules } from "node:module";
import esbuild from "esbuild";

const projectDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const result = await esbuild.build({
  entryPoints: [join(projectDir, "src/apps/demo-app.ts")],
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "es2022",
  minify: true,
  legalComments: "none",
  // The shared client code mentions Node built-ins; the App itself never calls them.
  external: [...builtinModules, ...builtinModules.map((name) => `node:${name}`)],
  write: false,
});

// The script is embedded in an HTML document, so closing tags must not appear literally.
const script = result.outputFiles[0]?.text ?? "";
writeFileSync(join(projectDir, "src/apps/demo-app.bundle.txt"), script.replace(/<\/script/gi, "<\\/script"));
console.log(`Demo app bundle: ${script.length} bytes`);
