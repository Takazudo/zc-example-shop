import { adminImages, checkRedirectLimits } from "./images.mjs";
import { execFileSync } from "node:child_process";
import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { runtime, origin, visitor, email, temp } from "./runtime.mjs";

import seed from "../seed-manifest.json" with { type: "json" };

await checkRedirectLimits();
const reference = process.env.SHOP_REFERENCE_DIST || "dist-site";
const baseline = "https://static.example.test";
const product = "/products/ledger-notebook";
const output = "test-results/browser";
await mkdir(output, { recursive: true });
const app = await runtime(await temp());
const browser = await chromium.launch({
  executablePath: existsSync("/usr/bin/chromium")
    ? "/usr/bin/chromium"
    : undefined,
});
const revision = execFileSync("git", ["rev-parse", "HEAD"], {
  encoding: "utf8",
}).trim();
const reports = [];
try {
  await app.setup();
  for (const [width, height] of [
    [390, 844],
    [1440, 900],
  ]) {
    const locale = width === 390 ? "ja" : "en";
    const context = await browser.newContext({
      viewport: { width, height },
      locale,
      colorScheme: "light",
      serviceWorkers: "block",
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => {
      errors.push(e.message);
      console.log("browser", e.message.slice(0, 140));
    });
    const admin = adminImages(app.admin);
    await context.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      const path = url.pathname + url.search;
      if (url.origin === baseline) {
        const file = /^\/(?:assets|uploaded-assets)\//.test(url.pathname)
          ? url.pathname
          : "/index.html";
        return route.fulfill({ path: reference + file });
      }
      if (![origin, visitor].includes(url.origin)) return route.abort();
      const headers = await req.allHeaders();
      delete headers["content-length"];
      delete headers.host;
      delete headers["accept-encoding"];
      const result = await (url.origin === origin ? admin.request : app.read)(
        path,
        {
          method: req.method(),
          headers,
          body: req.postDataBuffer() ?? undefined,
        },
      );
      const out = Object.fromEntries(result.headers);
      delete out["content-length"];
      delete out["content-encoding"];
      if (result.status >= 400)
        console.log("HTTP", result.status, url.pathname);
      return route.fulfill({
        status: result.status,
        headers: out,
        body: Buffer.from(await result.arrayBuffer()),
      });
    });
    for (const path of seed.paths) {
      const pair = [], images = [];
      for (const host of [baseline, visitor]) {
        await page.goto(host + path);
        await page.locator("h1").first().waitFor({ timeout: 8000 });
        await page.evaluate(async () => {
          await document.fonts.ready;
          await Promise.all(
            [...document.images].map((img) => {
              img.loading = "eager";
              return img.decode();
            }),
          );
        });
        const measured = await page.evaluate(() => {
          const css = getComputedStyle(document.documentElement);
          const metrics = [
            ...document.querySelectorAll(
              "h1,h2,h3,p,img,nav a,button,input,textarea,select,summary,[data-slug],.text-shop-price,.text-shop-accent",
            ),
          ]
            .filter((e) => e.getBoundingClientRect().width > 0)
            .map((el) => {
              const { x, y, width, height } = el.getBoundingClientRect();
              const s = getComputedStyle(el);
              return [
                el.tagName,
                el.textContent.slice(0, 60),
                x,
                y,
                width,
                height,
                s.fontFamily,
                s.fontSize,
                s.lineHeight,
                s.color,
                s.padding,
                s.margin,
                s.backgroundColor,
                s.borderRadius,
                s.outline,
                s.letterSpacing,
                s.fontWeight,
                el.scrollHeight,
              ];
            });
          return {
            overflow: document.documentElement.scrollWidth - innerWidth,
            measure: css.getPropertyValue("--container-shop-page"),
            metrics,
          };
        });
        pair.push(measured);
        images.push(await page.screenshot({
          path:
            output +
            "/" +
            width +
            "-" +
            (host === visitor ? "visitor" : "original") +
            "-" +
            (path.slice(1).replaceAll("/", "_") || "home") +
            ".png",
          fullPage: true,
        }));
      }
      const pixels = images[0].equals(images[1]);
      const match = pixels && JSON.stringify(pair[0]) === JSON.stringify(pair[1]);
      reports.push({ revision, reference, width, height, locale, path, match, pixels, pair });
      console.log(
        width,
        path,
        match,
        pair[0].metrics.length,
        pair[1].metrics.length,
      );
      await writeFile(
        output + "/metrics.json",
        JSON.stringify(reports, null, 2),
      );
    }
    for (const host of [baseline, visitor]) {
      await page.goto(host + "/products");
      const desk = page.getByRole("button", {name: "Desk", exact: true});
      await page.getByRole("combobox").selectOption("price-asc");
      await expect(page).toHaveURL(/sort=price-asc/);
      await page.keyboard.press("Shift+Tab");
      await desk.focus();
      await expect(desk).toHaveCSS("outline-width", "2px");
      await expect(desk).toHaveCSS("outline-offset", "2px");
      await page.keyboard.press("Enter");
      await expect(desk).toHaveAttribute("aria-pressed", "true");
      await page.getByRole("searchbox").fill("Ledger");
      await expect(page.locator('a[href="/products/ledger-notebook"]').first()).toBeVisible();
      await expect(page.locator('a[href="/products/brass-rule"]')).toBeHidden();
      await page.goto(host + "/products/field-pen");
      await expect(page.locator("span.text-shop-accent").first()).toBeVisible();
      await page.goto(host + "/products/rain-cape");
      await expect(page.getByRole("button", {name:"Sold out"})).toBeDisabled();
      await page.goto(host + product);
      await page.getByLabel("Increase quantity", {exact:true}).click();
      await page.getByRole("button", {name:"Add to cart"}).click();
      await page.getByText("view cart", {exact:true}).click();
      const total = page.locator('[aria-label^="Line total"]');
      await expect(total).toHaveText("$48.00");
      await page.locator('[aria-label^="Decrease quantity"]').click();
      await expect(total).toHaveText("$24.00");
      await page.goto(host + "/checkout");
      await expect(page.locator('[data-total="subtotal"]')).toHaveText("$24.00");
      await expect(page.locator('[data-total="total"]')).toHaveText("$32.00");
      await page.goto(host + "/faq");
      await page.locator("summary").first().click();
      await expect(page.locator("details[open]")).toHaveCount(1);
    }
    if (width === 390) {
      await page.goto(origin + "/signin");
      await page.locator("input[name=email]").fill(email);
      await page.locator('form[action="/signin/code"] button').first().click();
      await page.waitForURL(/sent=1/);
      await page.locator("input[name=code]").fill(app.messages.at(-1).code);
      await page.locator('form[action="/signin/verify"] button').click();
      await page.waitForURL(/\/team/);
      await context
        .storageState({ path: undefined })
        .then((state) => (globalThis.session = state.cookies));
    } else await context.addCookies(globalThis.session);
    for (const path of [
      "/team",
      "/content",
      "/assets",
      "/composer",
      "/projects/zc-example-shop/members",
    ]) {
      await page.goto(origin + path);
      if (["/content", "/assets", "/composer"].includes(path)) {
        await page
          .locator(".cms-opening")
          .waitFor({ state: "hidden", timeout: 30000 });
        await page
          .locator("main h1")
          .filter({ visible: true })
          .filter({ hasNotText: /Opening the project|プロジェクトを開いています/ })
          .first()
          .waitFor({ timeout: 30000 });
        await expect(page.locator("html")).toHaveAttribute("lang", locale);
        await page
          .getByText(
            path === "/content"
              ? (locale === "ja" ? "コンテンツの種類" : "Content types")
              : path === "/assets"
                ? "All assets"
                : "Page composition",
            { exact: true },
          )
          .first()
          .waitFor({ state: "attached", timeout: 30000 });
      }
      if (width === 1440 && ["/content", "/composer"].includes(path)) {
        const evidence = await admin.preview(page);
        await writeFile(output + "/" + width + "-admin-" + path.slice(1) + "-images.json",
          JSON.stringify(evidence, null, 2));
        console.log(width, path, "verified 307 → 200 and decoded", evidence.length);
      }
      if (path === "/assets") {
        const thumbs = page.locator(".cms-asset-thumb img");
        await expect(thumbs).toHaveCount(seed.pins.length, {timeout: 30000});
        await thumbs.evaluateAll(images => Promise.all(images.map(img => {
          img.loading = "eager";
          return img.decode();
        })));
        console.log(width, "decoded shop thumbnails", await thumbs.count());
      }
      console.log(
        width,
        path,
        (await page.locator("body").innerText()).slice(0, 145),
      );
      await page.screenshot({
        path:
          output +
          "/" +
          width +
          "-admin-" +
          path.slice(1).replaceAll("/", "_") +
          ".png",
      });
      await page.keyboard.press("Tab");
      assert.ok(
        await page.evaluate(() => document.activeElement !== document.body),
      );
    }
    assert.deepEqual(errors, []);
    await context.close();
  }
  assert.ok(reports.every((r) => r.match && r.pair[1].overflow === 0));
} finally {
  await browser.close();
  await app.close();
}
