import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile, copyFile, readdir } from "node:fs/promises";

const sha = execFileSync("git", ["rev-parse", "HEAD"], {
  encoding: "utf8",
}).trim();
const config = {
  format: "esm",
  bundle: true,
  platform: "neutral",
  target: "es2022",
  conditions: ["worker", "browser"],
  mainFields: ["module", "main"],
  loader: { ".css": "text" },
  external: ["cloudflare:workers"],
  define: {
    BUILD_SHA: JSON.stringify(sha),
    "process.env.NODE_ENV": '"production"',
  },
};
await mkdir("dist/public/styles", { recursive: true });
await mkdir("dist-hosted-editor/styles", { recursive: true });
const css = (await readdir("dist-site/assets")).filter((p) =>
  p.endsWith(".css"),
);
if (css.length !== 1) throw Error("Expected one comparison stylesheet");
for (const root of ["dist/public", "dist-hosted-editor"])
  await copyFile("dist-site/assets/" + css[0], root + "/styles/base.css");
await build({
  ...config,
  entryPoints: ["components/pack.ts"],
  outfile: "dist/pack.mjs",
});
const { componentPack } = await import("../dist/pack.mjs");
await writeFile("dist/manifest.json", JSON.stringify(componentPack.manifest));
for (const name of ["cms", "visitor", "mail", "initialize", "client"]) {
  const src =
    name === "initialize" ? "scripts/initialize.js" : "workers/" + name + ".js";
  await build({
    ...config,
    entryPoints: [src],
    outfile:
      name === "client" ? "dist/public/client.js" : "dist/" + name + ".mjs",
    minify: name !== "initialize",
  });
}
