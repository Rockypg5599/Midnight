# Midnight

**A new year. A new beginning.** Midnight is a self-contained New Year countdown for the final moments of 2026 and the first moment of 2027. The experience is built with semantic HTML, CSS, vanilla JavaScript, Three.js, and Vite; it has no backend or account system.

## Event and experience

- Counts down to **1 January 2027 at 00:00 Europe/London**. The target is timezone-aware and does not depend on the visitor’s local timezone.
- Shows days, hours, minutes, and seconds, with a celebratory **Happy New Year 2027** state at zero.
- Features a procedural, animated clock sculpture with metallic details, restrained stardust, and a warm-light celebration pulse. The scene uses no external 3D model or environment texture.
- Provides a London clock, responsive desktop and mobile layouts, a share action, and an ambient-motion toggle. The system reduced-motion preference is respected.
- Uses the original Midnight clock-and-horizon emblem and a matching SVG favicon.

## SceneSync

SceneSync is an integrated second view of Midnight, not a separate site. Browse curated moments, search/filter and favourite them, keep a local custom-scene collection, and calculate when to start playback so a manually confirmed scene timestamp lands on a chosen instant. Curated timestamps are intentionally blank and unverified; the calculator requires a timestamp you enter and explicitly confirm for the selected edition. Local scenes, favourites, and recent selections use browser storage and can be imported/exported as JSON.

The countdown is local and wall-clock re-anchored, with timezone/DST handling and optional best-effort browser reminders. Reminders can be delayed or missed while a browser is suspended. The optional Tampermonkey userscript reads accessible page-visible video state only. It never seeks, presses play, handles DRM, or contacts a backend. Install it from the integrated [SceneSync Companion portal](https://rockypg5599.github.io/Midnight/scripts/), review and confirm it in Tampermonkey, then calculate a session and export it to a supported streaming page. In the companion, **Test** displays a manual seek point five seconds before the saved scene timestamp, while **Calculate** displays the scheduled playback start and countdown. Both remain advisory; playback is never controlled. The portal's connection check waits for a one-time, nonce-based reply from a running companion. Notifications and cross-tab status are optional—the manual countdown always works without them.

```text
css/scenesync.css                         Integrated SceneSync UI
js/scenesync/app.js                       Library, local scenes, console, reminders and companion
js/scenesync/presets.json                 Curated scenes with unverified/null timestamps
js/scenesync/timing.js                    Timestamp, timezone and absolute scheduling helpers
public/scripts/index.html                   Integrated companion installation portal
public/scripts/install.css                   Responsive, reduced-motion-aware portal styling
public/scripts/install.js                    Nonce-based companion connection check
public/scripts/midnight-scenesync.user.js    Optional manual-first userscript
public/scripts/midnight-scenesync.meta.js    Tampermonkey update metadata
```

## Development

Use Node.js 22.12 or newer.

```sh
npm ci
npm run dev
npm run build
npm run preview
```

`npm run build` writes the production site to `dist/` and then inlines the local CSS and JavaScript into the HTML. The result is suitable for static hosting and the configured GitHub Pages workflow at `.github/workflows/deploy.yml`. Set the repository’s Pages source to **GitHub Actions** for deployment.

## Main files

```text
index.html                    Midnight homepage and event content
css/midnight-brand.css        Brand palette and typography tokens
css/midnight.css              Responsive layout, atmosphere, and interactions
js/midnight/home.js           Page integration, clock, share, and motion control
js/midnight/countdown.js      Europe/London target, timer, and celebration event
js/midnight/scene.js          Animated Three.js clock and particle scene
public/midnight-mark.svg      Midnight brand emblem
favicon.svg                   Browser icon
```
