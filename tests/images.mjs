import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import seed from "../seed-manifest.json" with { type: "json" };
import { origin } from "./runtime.mjs";

// Playwright fulfills intercepted requests itself. Resolve only the CMS's
// one-hop asset alias, retaining the original URL in the preview DOM.
export function adminImages(admin) {
  const receipts = new Map();
  async function request(path, init) {
    const first = await admin(path, init);
    if (path.startsWith("/uploaded-assets/asset-")) assert.equal(first.status, 307);
    if (first.status !== 307) return first;
    assert.equal(init.method, "GET");
    const pin = seed.pins.find(p => path === "/uploaded-assets/asset-" + p.assetId);
    assert.ok(pin, "Unexpected redirect source");
    const location = first.headers.get("location");
    assert.ok(location === pin.url || location === origin + pin.url,
      "Expected the exact same-origin version of the requested asset");
    const target = new URL(location, origin);
    assert.equal(target.origin, origin);
    const last = await admin(target.pathname, init);
    assert.equal(last.status, 200, "Asset redirect must terminate after one hop");
    const type = last.headers.get("content-type");
    assert.equal(type, pin.mimeType);
    const bytes = Buffer.from(await last.clone().arrayBuffer());
    assert.equal(bytes.length, pin.byteLength);
    const checksum = createHash("sha256").update(bytes).digest("hex");
    assert.equal(checksum, pin.checksum);
    receipts.set(path, { target: target.pathname, statuses: [first.status, last.status], type, checksum });
    return last;
  }

  async function preview(page) {
    const frame = page.frameLocator("iframe");
    const images = frame.locator('img[src^="/uploaded-assets/asset-"]');
    await images.nth(7).waitFor({state: "attached", timeout: 15000});
    const decoded = await images.evaluateAll(nodes => Promise.all(nodes.map(async img => {
      img.loading = "eager";
      await img.decode();
      return { src: img.currentSrc, naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight };
    })));
    assert.equal(decoded.length, 8);
    return decoded.map(({src, ...size}) => {
      const url = new URL(src);
      assert.equal(url.origin, origin);
      assert.ok(size.naturalWidth > 0 && size.naturalHeight > 0);
      const receipt = receipts.get(url.pathname);
      assert.ok(receipt, "No verified 307 → 200 for " + url.pathname);
      return { path: url.pathname, ...receipt, ...size };
    });
  }
  return { request, preview };
}

// Exercise refusals without a network request or a session.
export async function checkRedirectLimits() {
  const pin = seed.pins[0];
  const path = "/uploaded-assets/asset-" + pin.assetId;
  for (const location of [null, "https://elsewhere.test" + pin.url, "//elsewhere.test" + pin.url,
    "/team", seed.pins[1].url, pin.url + "?extra", path, pin.url]) {
    const calls = [];
    const { request } = adminImages(async url => {
      calls.push(url);
      return new Response(null, { status: 307, headers: location ? { location } : {} });
    });
    await assert.rejects(request(path, { method: "GET" }), /exact same-origin|after one hop/);
    assert.deepEqual(calls, location === pin.url ? [path, pin.url] : [path]);
  }
}
