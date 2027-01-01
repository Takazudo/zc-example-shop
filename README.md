# Nightjar Supply

This fictional shop runs at https://zc-example-shop.zudolab.dev with a private team console and editor at https://zc-example-shop-cms.zudolab.dev. The visitor Worker reads published versions through a private binding. Only the demo cart persists locally. Checkout, newsletter and contact forms send nothing. Use synthetic data only.

The source pack, tests, 16 WebPs and English seed records come from [demo-webshop](https://github.com/Takazudo/zudo-composer/tree/c171ae96b60e0f379b7e7994b073509edd1a2c9a/packages/demo-webshop) under the included MIT license. Keep the package self-reference `demo-webshop/components` and the `shop-` CSS namespace. The 44 initial entries produce 21 paths, including 12 product details and three category shelves.

## Verify locally

Use Node 26.15.0, pnpm 12.30.1, Chromium and actionlint 1.7.9.

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm build
pnpm test:local
pnpm test:browser
pnpm cf:check
actionlint
```

For independent comparisons, set SHOP_REFERENCE_DIST to the absolute dist-site directory of the original host built as in the verification workflow. The browser tests intercept synthetic origins and keep their images and measurements under test-results.

Edit structure in site-project.ts. Run `pnpm exec zudo-composer generate` followed by `pnpm exec zudo-composer generate --check`. Keep the original CMS fixtures intact. After initialization all edits and history belong to the hosted stores. A build never initializes them.

Read the [host contract](docs/host-contract.md) and [operator guide](docs/operations.md) before preparing a deployment. Only a verified main push may deploy to production. There are no preview deployments.
