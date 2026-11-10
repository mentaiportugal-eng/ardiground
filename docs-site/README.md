# Ardiground docs site

The documentation site, built with [Docusaurus](https://docusaurus.io/) and styled with the app's design system (colours, fonts, radii and the squiggle underline from `frontend/angular-app/src/styles.scss`, mapped onto Docusaurus's theme variables in `src/css/custom.css`).

It's the user guide, for people using Ardiground, at `/guide`. The pages are in `guide/`.

## Running it

```
npm install
npm start        # http://localhost:3000, reloads on change
npm run build    # static site in build/
npm run serve    # serves build/
```

## Adding a page

Add a Markdown file to `guide/` and list it in `sidebars.guide.js`.

## Deploying

A Vercel project with Root Directory `docs-site` and framework preset Docusaurus. See [docs/DEPLOY_VERCEL.md](../docs/DEPLOY_VERCEL.md).
