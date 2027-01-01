import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const read = (p) => readFileSync(p, "utf8");
const pkg = JSON.parse(read("package.json"));
assert.equal(process.versions.node, pkg.engines.node);
const git = "git+https://github.com/Takazudo/zudo-composer.git#";
const tool = "ad333037117c5352ceb56763edb7aa289834ffcb";
const contract = "c0b452da075b66757c60bd0d721a47062d4354d0";
assert.equal(pkg.devDependencies["zudo-composer"], git + tool);
assert.equal(
  pkg.devDependencies["@zudo-composer/component-contract"],
  git + contract,
);
assert.equal(pkg.devDependencies["@takazudo/zfb"], "10.2.1");
assert.equal(
  JSON.parse(read("node_modules/zudo-composer/package.json")).peerDependencies[
    "@takazudo/zfb"
  ],
  "10.1.0 || 10.2.0 || 10.2.1",
);
assert.doesNotMatch(
  read("pnpm-lock.yaml") + read("package.json"),
  /\b(?:workspace|file|link):/,
);
assert.match(read("pnpm-workspace.yaml"), /^strictPeerDependencies: true$/m);
const keys = [
  "DOTENV_PUBLIC_KEY_PRODUCTION",
  "AUTH_SECRET",
  "BOOTSTRAP_EMAIL",
  "FROM",
];
assert.equal(
  read(".env.production.example"),
  keys.map((k) => k + "=\n").join(""),
);
for (const path of execFileSync("git", ["ls-files", "-z"], {
  encoding: "utf8",
}).split("\0")) {
  if (/(^|\/)\.env|\.dev\.vars|\.(?:pem|key)$/.test(path))
    assert.ok([".env.production", ".env.production.example"].includes(path));
}
function check(text) {
  const seen = new Set();
  for (const line of text.split(/\r?\n/)) {
    if (!line || /^#[# /-]*$/.test(line)) continue;
    const m = /^([A-Z_]+)="([^"]+)"$/.exec(line);
    if (!m || !keys.includes(m[1]) || seen.has(m[1]))
      throw Error("Unexpected production profile entry");
    seen.add(m[1]);
    if (
      !(
        m[1] === keys[0]
          ? /^(02|03)[0-9a-f]{64}$/
          : /^encrypted:[a-zA-Z0-9+/]{80,}={0,2}$/
      ).test(m[2])
    )
      throw Error("Invalid production profile format");
  }
  for (const key of keys.filter((k) => k !== "BOOTSTRAP_EMAIL"))
    if (!seen.has(key)) throw Error("Incomplete encrypted profile");
}
if (existsSync(".env.production")) check(read(".env.production"));
assert.throws(() => check('AUTH_SECRET="plaintext"'));
assert.throws(() => check('DOTENV_PRIVATE_KEY_PRODUCTION="invalid"'));
