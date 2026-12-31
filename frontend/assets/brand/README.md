# Logo

The logo is two vector drawings. Everything else is made from them.

| Master | Use |
|---|---|
| `public/logo.svg` | The full emblem (eagle and shield). Navbar, footer, sign-in, dashboards and the 404 page. |
| `src/app/icon.svg` | The plain shield, for places too small for the emblem. Next.js serves it as the browser tab icon. |

After changing either one, run:

```bash
cd frontend
bash scripts/generate-pwa-icons.sh
```

It writes `public/logo.png` (social cards, the wallet prompt, the repository
README), `src/app/favicon.ico`, `src/app/apple-icon.png` and the three app icons
in `public/icons/`. Use the emblem at 28 px or larger and the shield below that.

## Earlier artwork

`logo-transparent.png` and `logo-on-white.png` (401×420) are the original bitmap
logo that the vector emblem was redrawn from. They are kept for reference; no
page or script uses them.
