import { adminImages } from "./images.mjs";
import { chromium, expect } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { runtime, origin, temp, login } from "./runtime.mjs";

const output = process.env.SHOP_EDITOR_REFERENCE ? "test-results/editor-reference" : "test-results/editor";
await mkdir(output, { recursive: true });

const browser = await chromium.launch({
  executablePath: existsSync("/usr/bin/chromium")
    ? "/usr/bin/chromium"
    : undefined,
});
const detail =
  "/content?provider=content-filesystem&model=products&entry=ledger-notebook";
const title = (page) =>
  page.getByRole("textbox", { name: "Name", exact: true });
const open = async (page, path) => {
  await page.goto(origin + path, { waitUntil: "domcontentloaded" });
};
const previews = new WeakMap();
const capture = async (page, state) => {
  const width = page.viewportSize().width;
  const locale = await page.evaluate(() => navigator.language);
  const name = width + (locale === (width === 390 ? "ja" : "en") ? "" : "-" + locale) + "-" + state;
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() => !document.getAnimations().some(a => a.playState === "running" && a.effect?.getComputedTiming().iterations !== Infinity));
  // Wait for content placement, the Markdown surface and layout after typing.
  await page.evaluate(() => new Promise((resolve, reject) => {
    const deadline = setTimeout(() => {
      observer.disconnect();
      clearTimeout(timer);
      reject(new Error("Editor did not settle"));
    }, 15000);
    let timer;
    const ready = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { observer.disconnect(); clearTimeout(deadline); resolve(); }, 1000);
    };
    const observer = new MutationObserver(ready);
    observer.observe(document.body, {subtree:true, childList:true, characterData:true});
    ready();
  }));
  if (page.viewportSize().width === 1440 && ["empty-title", "long-title", "saved"].includes(state)) {
    const evidence = await previews.get(page)(page);
    await writeFile(output + "/" + name + "-images.json", JSON.stringify(evidence, null, 2));
    console.log(output, name, "verified 307 → 200 and decoded", evidence.length);
  }
  await page.screenshot({ animations:"disabled", caret:"hide", path: output + "/" + name + ".png" });
  const measured = await page.evaluate(() => ({
    locale: navigator.language,
    documentLanguage: document.documentElement.lang,
    // Keep the actual chrome language visible even when the host content is English.
    controlsText: [...document.querySelectorAll("button,h1,[role=alert]")]
      .filter(el => el.getBoundingClientRect().width > 0)
      .map(el => el.getAttribute("aria-label") || el.textContent.trim()),
    viewport: [innerWidth, innerHeight],
    overflow: document.documentElement.scrollWidth - innerWidth,
    controls: [
      ...document.querySelectorAll("h1,h2,input,button,[role=dialog],textarea"),
    ]
      .filter((el) => el.getBoundingClientRect().width > 0)
      .map((el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        const {
          fontSize,
          fontFamily,
          lineHeight,
          padding,
          margin,
          outline,
          color,
        } = getComputedStyle(el);
        return {
          tag: el.tagName,
          focused: document.activeElement === el,
          x,
          y,
          width,
          height,
          fontSize,
          fontFamily,
          lineHeight,
          padding,
          margin,
          outline,
          color,
        };
      }),
  }));
  await writeFile(
    output + "/" + name + ".json",
    JSON.stringify(measured, null, 2),
  );
  expect(measured.overflow).toBe(0);
  console.log(
    name,
    await page.evaluate(() => ({
      width: innerWidth,
      overflow: document.documentElement.scrollWidth - innerWidth,
      focus: document.activeElement.tagName,
    })),
  );
};
async function exercise(width, locale) {
  const opening = locale === "ja" ? "プロジェクトを開いています…" : "Opening the project…";
  const retry = locale === "ja" ? "再試行" : "Try again";
  const ja = locale === "ja";
  const action = ja ? "公開" : "Publish";
  const saveName = ja ? "下書きを保存" : "Save draft";
  const button = (scope, name) => scope.getByRole("button", { name, exact: true });
  const save = p => button(p, saveName);
  const saved = p => p.locator(".cms-save-hint").filter({ hasText: ja ? "下書き保存済み" : "Draft saved" });
  const app = await runtime(await temp());
  let page;
  try {
    await app.setup();
    const cookie = await login(app);
    const make = async (cookie, firstBundle) => {
      const ctx = await browser.newContext({
        viewport: { width, height: width === 390 ? 844 : 900 },
        locale,
        colorScheme: "light",
      });
      await ctx.addCookies([
        {
          name: cookie.split("=")[0],
          value: cookie.slice(cookie.indexOf("=") + 1),
          url: origin,
          httpOnly: true,
          secure: true,
        },
      ]);
      const p = await ctx.newPage();
      const images = adminImages(app.admin);
      previews.set(p, images.preview);
      p.setDefaultTimeout(35000);
      await ctx.route("**/*", async (route) => {
        const req = route.request(),
          url = new URL(req.url());
        if (url.origin !== origin) return route.abort();
        const headers = await req.allHeaders();
        if (firstBundle && /^\/assets\/bootstrap-[\w-]+\.js$/.test(url.pathname)) {
          const pending = firstBundle;
          firstBundle = undefined;
          await pending;
          return route.fulfill({ status: 503, body: "" });
        }
        delete headers.host;
        delete headers["content-length"];
        delete headers["accept-encoding"];
        const res = await images.request(url.pathname + url.search, {
          method: req.method(),
          headers,
          body: req.postDataBuffer() ?? undefined,
        });
        const out = Object.fromEntries(res.headers);
        delete out["content-length"];
        delete out["content-encoding"];
        return route.fulfill({
          status: res.status,
          headers: out,
          body: Buffer.from(await res.arrayBuffer()),
        });
      });
      return p;
    };
    // Delay and fail the first editor bootstrap chunk so both opening and retry are observable.
    const gate = Promise.withResolvers();
    page = await make(cookie, gate.promise);
    try {
      await open(page, detail);
      await page.getByText(opening, { exact: true }).first().waitFor();
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      await capture(page, "opening");
    } finally {
      gate.resolve();
    }
    const again = page.getByRole("button", { name: retry, exact: true });
    await again.waitFor();
    await expect(page.getByRole("heading", {
      name: locale === "ja" ? "エディターを開けませんでした" : "The editor could not be opened",
      exact: true,
    })).toBeVisible();
    await expect(page.getByRole("alert")).toContainText(locale === "ja"
      ? "エディターの一部を読み込めませんでした。" : "Part of the editor did not load.");
    await capture(page, "retry");
    await again.click();
    await expect(title(page)).toHaveValue("Ledger Notebook A5", {timeout: 30000});
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    console.log(width, locale, opening, retry, "→ Ledger Notebook A5");
    await title(page).fill("");
    await capture(page, "empty-title");
    await title(page).fill("A long title for the next product ".repeat(10));
    await capture(page, "long-title");
    await title(page).fill("A local draft for review");
    await save(page).click();
    await saved(page).waitFor();
    const toast = page.locator(".cms-toast");
    await expect(toast).toHaveText(ja ? "下書きを保存しました" : "Draft saved");
    await capture(page, "saved");
    // Keep the save confirmation in the saved state only, outside the next dialog.
    await expect(toast).toHaveText("", { timeout: 10000 });
    if (width === 390)
      await page.getByRole("button", { name: ja ? "ナビゲーションを開く" : "Open navigation" }).click();
    await page.getByRole("button", { name: ja ? /^下書き 1$/ : /^Drafts 1$/ }).click();
    async function activateWithKeyboard(control) {
      for (let step = 0; step < 15; step++) {
        if (await control.evaluate((el) => el === document.activeElement)) break;
        await page.keyboard.press("Tab");
      }
      await expect(control).toBeFocused();
      await page.keyboard.press("Enter");
    }
    const publish = page.getByRole("button", { name: action + "…" });
    if (width === 390) {
      // The native modal is above the narrow drawer's inert main region.
      await expect(publish).toBeVisible();
      await capture(page, "drafts");
      await activateWithKeyboard(publish);
    } else {
      await capture(page, "drafts");
      await publish.click();
    }
    const review = page.getByRole("dialog", { name: action, exact: true });
    await expect(
      review.getByRole("button", { name: action, exact: true }),
    ).toBeEnabled({ timeout: 15000 });
    await expect(review).toContainText(ja
      ? "公開すると、1件のエントリーに変更が反映されます。"
      : "1 entry changes in the published content.");
    await capture(page, "review");
    const product = "/products/ledger-notebook";
    const draft = "A local draft for review";
    expect(await (await app.read(product)).text()).not.toContain(draft);
    if (width === 390) await activateWithKeyboard(button(review, action));
    else await button(review, action).click();
    await page.getByText(ja ? "CMS に公開しました" : "Published to the CMS", { exact: true }).waitFor();
    expect(await (await app.read(product)).text()).toContain(draft);
    console.log(width, locale, saveName, action, "→ synthetic visitor verified");
    const collapse = page.getByRole("button", { name: ja ? "サイドバーを閉じる" : "Collapse sidebar" });
    if (width === 390 && (await collapse.isVisible())) await collapse.click();
    await title(page).fill("Unsaved in the first browser");
    const other = await make(cookie);
    await open(other, detail);
    await title(other).fill("Saved in the second browser");
    await save(other).click();
    await saved(other).waitFor();
    await save(page).click();
    const conflict = page.getByRole("dialog", {
      name: ja ? "同じ項目が別の場所でも変更されました" : "Changed in two places",
    });
    await expect(conflict).toBeVisible({ timeout: 15000 });
    await expect(conflict).toContainText(ja ? "自分の入力内容" : "Your text");
    await expect(conflict).toContainText(ja ? "別の場所で保存された内容" : "Saved elsewhere");
    await expect(save(conflict)).toBeVisible();
    await capture(page, "conflict");
    await button(conflict, ja ? "編集を続ける" : "Keep editing").click();
    await expect(title(page)).toHaveValue("Unsaved in the first browser");

    const historyName = ja ? "履歴" : "History";
    await button(other, historyName).click();
    const history = other.getByRole("dialog", { name: historyName, exact: true });
    const compare = history.getByRole("button", {
      name: ja ? /^第[0-9]+版と比較$/ : /^Compare version [0-9]+$/,
    }).first();
    await compare.click();
    await expect(history.getByRole("table")).toContainText("Saved in the second browser");
    await expect(history.getByRole("table")).toContainText(draft);
    await expect(history.getByRole("button", {
      name: ja ? /^第[0-9]+版を復元$/ : /^Restore version [0-9]+$/,
    }).first()).toBeEnabled();
    await capture(other, "history");
    await other.keyboard.press("Escape");
    await expect(history).toBeHidden();
    console.log(width, locale, "conflict resolved locally,", historyName, "comparison verified");
    await open(other, "/content?provider=content-filesystem&model=products");
    await other.getByRole("button", { name: /^Add entry/ }).click();
    await title(other).waitFor();
    await capture(other, "new");
    const invite = await app.admin("/projects/zc-example-shop/invite", {
      method: "POST",
      headers: {
        origin,
        cookie,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: "email=writer%40example.test",
    });
    expect(invite.status).toBe(303);
    const verified = await app.admin("/signin/verify", {
      method: "POST",
      headers: { origin, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ code: app.messages.at(-1).code }).toString(),
    });
    const member = await make(
      verified.headers.get("set-cookie").split(";")[0],
    );
    const denial = await member.goto(
      origin + "/projects/zc-example-shop/members",
    );
    expect(denial.status()).toBe(403);
    await capture(member, "permission-denied");
    const guest = await make("invalid=invalid");
    await open(guest, "/signin?sent=1");
    await guest.locator("input[name=code]").fill("invalid");
    await guest.locator('form[action="/signin/verify"] button').click();
    await guest.locator("[autofocus]").waitFor();
    await capture(guest, "error");
  } catch (error) {
    if (page) console.log((await page.locator("body").innerText()).slice(0, 500));
    throw error;
  } finally {
    for (const context of browser.contexts()) await context.close();
    await app.close();
  }
}
try {
  for (const width of [390, 1440])
    for (const locale of ["ja", "en"]) await exercise(width, locale);
} finally {
  await browser.close();
}
