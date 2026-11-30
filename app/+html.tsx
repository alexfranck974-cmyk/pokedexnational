import { ScrollViewStyleReset, useServerDocumentContext } from 'expo-router/html';
import type { PropsWithChildren } from 'react';

// Expo Router replaces the default web HTML shell with this file's output.
// PWA installability (manifest + icons) lives here since it's the one place
// that reaches the real <head>, before any React Native view renders.
//
// `bodyNodes` (SDK 58+) carries the hydration <script> bundles — the renderer
// (@expo/router-server's renderStreamingContent.js) never passes them as a
// prop to this component; it only puts them on ServerDocumentContext, read
// via useServerDocumentContext(). A 2026-10-25 fix destructured `bodyNodes`
// straight from props instead, which is always undefined — so it silently
// kept shipping a script-less HTML shell: the page paints its background
// color (from the <style> below) and nothing else ever becomes interactive,
// with zero console output since no app JS ever runs at all. Confirmed via
// `expo export -p web` producing index.html with no <script src> at all,
// despite the asset pipeline correctly resolving the real bundle URL —
// traced to this exact prop/context mismatch on 2026-11-30.
export default function Root({ children }: PropsWithChildren) {
  const { bodyNodes } = useServerDocumentContext();
  return (
    <html lang="fr">
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no, viewport-fit=cover" />
        <meta name="description" content="Suis ta progression dans le Pokédex National à travers ta collection de cartes Pokémon TCG." />

        <meta name="theme-color" media="(prefers-color-scheme: light)" content="#c81f34" />
        <meta name="theme-color" media="(prefers-color-scheme: dark)" content="#d33a4d" />

        <link rel="manifest" href="/manifest.json" />
        <link rel="icon" href="/pwa/icon-192.png" />
        <link rel="apple-touch-icon" href="/pwa/icon-192.png" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
        <meta name="apple-mobile-web-app-title" content="Pokédex" />

        {/* Prevents an unstyled flash of a scrollable body — Expo's recommended web reset. */}
        <ScrollViewStyleReset />

        {/*
          Long-pressing a card image is used app-wide to open the zoom view —
          without this, mobile browsers show their own "save image / open in
          new tab" callout on long-press instead, on top of (or overriding)
          our onLongPress handler.
        */}
        <style>{`
          img { -webkit-touch-callout: none; -webkit-user-select: none; user-select: none; }

          /*
            Without this, html/body default to the browser's white background.
            React Native Web doesn't paint over that until the app (or, with
            asyncRoutes, a given route's own JS chunk) has fetched and mounted —
            near-instant on a cached localhost dev server, but a real gap on a
            real mobile network, seen as a white flash on every navigation
            (installed PWA, real device — not reproducible on localhost, which
            is why this went unnoticed until now). Matches manifest.json's own
            background_color (the default Poké Ball dark palette) — light-mode/
            other-palette users get a brief dark flash instead of white, a
            smaller regression than the status quo for everyone else.
          */
          html, body { background-color: #14100f; }
        `}</style>
      </head>
      <body>
        {children}
        {bodyNodes}
      </body>
    </html>
  );
}
