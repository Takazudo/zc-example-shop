import { bindings, defineConfig } from "cf/config";
const prefix = "zc-example-shop";
const common = {
  workersDev: false,
  previewUrls: false,
  compatibilityDate: "2026-10-01",
};
const db = (name: string, id: string) =>
  bindings.d1({ name: prefix + "-" + name, id });
const files = {
  assets: {
    runWorkerFirst: true,
    htmlHandling: "none" as const,
    notFoundHandling: "none" as const,
  },
};
export function workers(ids: string[]) {
  return {
    mail: {
      ...common,
      name: prefix + "-mail",
      env: { SEND: bindings.sendEmail() },
    },
    cms: {
      ...common,
      ...files,
      name: prefix + "-cms",
      env: {
        FILES: bindings.assets(),
        MAIL: bindings.worker({ worker: prefix + "-mail" }),
        DB: db("teams", ids[0]),
        CONTENT_DB: db("content", ids[1]),
        AUTHORING_DB: db("authoring", ids[2]),
        ASSETS: bindings.r2({ name: prefix + "-assets" }),
        AUTH_ORIGIN: bindings.text("https://zc-example-shop-cms.zudolab.dev"),
        APP_CLIENTS: bindings.text("[]"),
      },
    },
    visitor: {
      ...common,
      ...files,
      name: prefix,
      env: {
        FILES: bindings.assets(),
        PUBLISHED: bindings.worker({
          worker: prefix + "-cms",
          exportName: "Published",
        }),
      },
    },
  };
}
export default defineConfig({ worker: workers([]).visitor });
