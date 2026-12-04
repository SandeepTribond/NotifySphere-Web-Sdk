# notifySphere Web Push SDK (beta)

Collect web push subscribers on your website and receive pushes sent from the [notifySphere](https://notifysphere.net) dashboard or REST API.

notifySphere is one platform for push notifications (Android, iOS, web), the WhatsApp Business API, deep links and in-app support. Website: [notifysphere.net](https://notifysphere.net). Dashboard: [dashboard.notifysphere.net](https://dashboard.notifysphere.net).

Status: beta. Tested in Chrome on desktop. Other browsers are still being verified.

## Install

```bash
npm install notifysphere-web
```

Or load it from a CDN with a script tag:

```html
<script src="https://cdn.jsdelivr.net/npm/notifysphere-web/dist/notifysphere.js"></script>
```

The service worker file is in the package at `notifysphere-web/dist/notifysphere-sw.js`, and on the CDN at `https://cdn.jsdelivr.net/npm/notifysphere-web/dist/notifysphere-sw.js`. Download it and serve it from your own site (see step 1).

## What you need

1. A notifySphere app with the Firebase **service account JSON** uploaded (Setting > Platform).
2. In the same Firebase project:
   - a **Web app** (Project settings > General > Add app > Web). Copy its config.
   - a **Web Push certificate** (Project settings > Cloud Messaging > Web Push certificates > Generate key pair). This public key is your `vapidKey`.
3. Your site on **https** (`http://localhost` works for testing).

## 1. Add the service worker

Copy `dist/notifysphere-sw.js` to the root of your site, so it loads from `https://yoursite.com/notifysphere-sw.js`. Browsers only allow a service worker from your own domain, so it can't be loaded from the CDN.

Already have a service worker? Add one line to it instead:

```js
importScripts('/notifysphere-sw.js');
```

## 2. Add the script

With npm (React, Next.js, Vue, any bundler), `import NotifySphere from 'notifysphere-web';` and call it the same way as below.

ES module in plain HTML:

```html
<script type="module">
  import NotifySphere from 'https://cdn.jsdelivr.net/npm/notifysphere-web/dist/notifysphere.mjs';

  NotifySphere.init({
    appId: 'YOUR_NOTIFYSPHERE_APP_ID',
    vapidKey: 'YOUR_WEB_PUSH_PUBLIC_KEY',
    firebase: {
      apiKey: '...',
      projectId: '...',
      messagingSenderId: '...',
      appId: '...',
    },
  });

  document.querySelector('#notify-me').addEventListener('click', () => NotifySphere.subscribe());
</script>
```

Script tag: load `notifysphere.js` and use `window.NotifySphere` the same way.

Do not put your notifySphere API key on a public website. That key can send pushes. The SDK works without it.

## 3. Ask at the right moment

Browsers block or hide permission prompts that appear on page load. Ask after a click:

- `NotifySphere.subscribe()` from your own button, or
- `NotifySphere.showPrompt({ title, message })` for a small card. The browser prompt opens only after the visitor clicks Allow. "Not now" hides it for 3 days.

## API

| Method | What it does |
|---|---|
| `init(options)` | Registers the service worker. Never prompts. Refreshes the token if permission was already given. |
| `subscribe()` | Asks for permission (call from a click) and registers the browser. Returns the subscription ID or `null`. |
| `unsubscribe()` | Stops pushes to this browser. |
| `identify({ id, name, email, phone, city, state })` | Links this browser to your user after login. |
| `setTags({ plan: 'pro' })` | Adds or changes tags. `null` removes a tag. |
| `logout()` | Detaches the user. The browser keeps getting pushes as an anonymous visitor. |
| `getSubscriptionId()` | The notifySphere subscription ID of this browser. |
| `getPermission()` / `isSupported()` | Permission state and browser support. |

`init` options: `appId`, `firebase`, `vapidKey` (required); `serviceWorkerPath` (default `/notifysphere-sw.js`), `serviceWorkerScope` (default `/`), `apiBaseUrl`, `debug`.

## What the service worker does

- Shows the notification: title, body, icon, large image, up to 2 buttons.
- Reports delivery (`/delivery/confirm`) right after showing it.
- On click: reports the click with the button id (`/onpress/handle`, `action_id`) and opens the URL. A button whose id is a URL opens that URL; otherwise the notification URL; otherwise your site.
- Only opens http(s) URLs.

## Develop

```bash
npm test        # unit tests for the service worker
npm run demo    # builds dist/ and serves the demo on http://localhost:5180
```

Demo config: copy `demo/config.example.js` to `demo/config.local.js` (gitignored).

## Browser support

Chrome, Edge, Firefox, Opera (desktop and Android). Safari on macOS 13+. iPhone and iPad (iOS 16.4+) only when the site is added to the Home Screen. Not yet tested: everything except Chrome desktop is still to verify.

## Guides and free tools

- [Web push setup docs](https://notifysphere.net/docs/web-push)
- [Send yourself a test web push in 2 minutes, no account](https://notifysphere.net/try)
- [VAPID key generator](https://notifysphere.net/tools/vapid-key-generator) and [push notification preview](https://notifysphere.net/tools/push-notification-preview)
- [Push notification service providers compared](https://notifysphere.net/blog/push-notification-service-providers)
- [Push notification automation: 6 flows with examples](https://notifysphere.net/blog/push-notification-automation)
