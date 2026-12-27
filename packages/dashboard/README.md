# R2-Explorer dashboard

Vue 3, TypeScript, Vite, Tailwind CSS and Reka UI. Run commands from the repository root.

```bash
pnpm --filter r2-explorer-dashboard dev        # set VUE_APP_SERVER_URL to use another API
pnpm build-dashboard                           # outputs packages/dashboard/dist/spa
pnpm --filter r2-explorer-dashboard typecheck
pnpm --filter r2-explorer-dashboard test
pnpm test:e2e
```

UI primitives live in `src/components/ui/`, design tokens in `src/css/app.css`.
