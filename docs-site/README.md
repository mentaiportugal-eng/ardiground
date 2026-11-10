# Ardiground docs site

The documentation site, built with [Docusaurus](https://docusaurus.io/) and styled with the app's design system (colours, fonts, radii and the squiggle underline from `frontend/angular-app/src/styles.scss`, mapped onto Docusaurus's theme variables in `src/css/custom.css`).

It has two parts:

| Path | Source | Who it's for |
| --- | --- | --- |
| `/guide` | `guide/` in this folder | People using Ardiground |
| `/developers` | `../docs/` (the repository's design docs) | People working on Ardiground |

## Running it

```
npm install
npm start        # http://localhost:3000, reloads on change
npm run build    # static site in build/
npm run serve    # serves build/
```

## Adding a page

- **User guide:** add a Markdown file to `guide/` and list it in `sidebars.guide.js`.
- **Developer docs:** add it to `../docs/` and list it in `sidebars.developers.js`. Pages in `docs/brand/` aren't published.

## Deploying

A Vercel project with Root Directory `docs-site`, framework preset Docusaurus, and **Include files outside the Root Directory** on (the developer docs live in `../docs`). See [docs/DEPLOY_VERCEL.md](../docs/DEPLOY_VERCEL.md).
