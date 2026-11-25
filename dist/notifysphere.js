(function () {
'use strict';
/*!
 * notifySphere Web SDK
 * Collect web push subscribers and receive pushes sent from the notifySphere dashboard.
 *
 * Security rules this file follows:
 * - The API key (if any) is only ever sent in the Authorization header. Never in a body, URL or log.
 * - Debug logs never print the config, the API key or the push token.
 */

const SDK_VERSION = '0.1.0';
const DEFAULT_API_BASE = 'https://api.notifysphere.in';
const FIREBASE_VERSION = '10.14.1';
const FIREBASE_CDN = `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}`;
const DB_NAME = 'notifysphere';
const DB_STORE = 'kv';
const PROMPT_LATER_KEY = 'ns_prompt_later_at';
const SESSION_KEY = 'ns_session_id';

const state = {
  config: null,
  ready: null,
  swReg: null,
  messaging: null,
  firebase: null,
  debug: false,
};

// ─── Logging (never pass secrets here) ────────────────────────────────────────

function log(...args) {
  if (state.debug) console.log('[notifySphere]', ...args);
}
function warn(...args) {
  console.warn('[notifySphere]', ...args);
}

// ─── IndexedDB (shared with the service worker) ───────────────────────────────

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(DB_STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idb(mode, fn) {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, mode);
      const req = fn(tx.objectStore(DB_STORE));
      tx.oncomplete = () => resolve(req && req.result);
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

const store = {
  get: (key) => idb('readonly', (s) => s.get(key)),
  set: (key, value) => idb('readwrite', (s) => s.put(value, key)),
  del: (key) => idb('readwrite', (s) => s.delete(key)),
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

function isSupported() {
  return (
    typeof window !== 'undefined' &&
    window.isSecureContext === true &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window &&
    'indexedDB' in window
  );
}

function getPermission() {
  return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
}

function sessionId() {
  try {
    let id = sessionStorage.getItem(SESSION_KEY);
    if (!id) {
      id = crypto.randomUUID();
      sessionStorage.setItem(SESSION_KEY, id);
    }
    return id;
  } catch {
    return crypto.randomUUID();
  }
}

function browserInfo() {
  const ua = navigator.userAgent || '';
  const match =
    ua.match(/(Edg)\/([\d.]+)/) ||
    ua.match(/(OPR)\/([\d.]+)/) ||
    ua.match(/(SamsungBrowser)\/([\d.]+)/) ||
    ua.match(/(Firefox)\/([\d.]+)/) ||
    ua.match(/(Chrome)\/([\d.]+)/) ||
    ua.match(/Version\/([\d.]+).*(Safari)/);
  let name = 'Browser';
  let version = '';
  if (match) {
    if (match[2] === 'Safari') {
      name = 'Safari';
      version = match[1];
    } else {
      name = { Edg: 'Edge', OPR: 'Opera', SamsungBrowser: 'Samsung Internet' }[match[1]] || match[1];
      version = match[2];
    }
  }
  const os = /Android/.test(ua)
    ? 'Android'
    : /iPhone|iPad|iPod/.test(ua)
      ? 'iOS'
      : /Mac OS X/.test(ua)
        ? 'macOS'
        : /Windows/.test(ua)
          ? 'Windows'
          : /Linux/.test(ua)
            ? 'Linux'
            : '';
  return { device_model: os ? `${name} on ${os}` : name, device_version: version };
}

function cleanTags(tags) {
  const out = {};
  if (!tags || typeof tags !== 'object') return out;
  for (const [k, v] of Object.entries(tags)) {
    if (v === undefined || v === null) continue;
    out[String(k)] = String(v);
  }
  return out;
}

function routesFor(cfg) {
  const base = cfg.apiBaseUrl.replace(/\/+$/, '');
  const app = encodeURIComponent(cfg.appId);
  if (cfg.apiKey) {
    return {
      users: `${base}/client/${app}/users`,
      logout: `${base}/client/${app}/logout`,
      click: `${base}/client/${app}/onpress/handle`,
      delivery: `${base}/client/${app}/delivery/confirm`,
    };
  }
  // Public routes: no key in the browser.
  return {
    users: `${base}/apps/${app}/users`,
    logout: `${base}/apps/${app}/logout`,
    click: `${base}/onpress/handle`,
    delivery: `${base}/delivery/confirm`,
  };
}

async function post(url, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (state.config.apiKey) headers.Authorization = `Bearer ${state.config.apiKey}`;
  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* empty body */
  }
  if (!res.ok) {
    throw new Error(`notifySphere request failed (${res.status})`);
  }
  return data;
}

function requireInit() {
  if (!state.config) throw new Error('notifySphere: call NotifySphere.init() first');
}

// ─── Firebase (token only; the service worker shows notifications itself) ─────

async function loadMessaging() {
  if (state.messaging) return state.messaging;
  const [{ initializeApp, getApps }, messagingMod] = await Promise.all([
    import(/* webpackIgnore: true */ `${FIREBASE_CDN}/firebase-app.js`),
    import(/* webpackIgnore: true */ `${FIREBASE_CDN}/firebase-messaging.js`),
  ]);
  const supported = await messagingMod.isSupported();
  if (!supported) throw new Error('notifySphere: this browser does not support web push');
  const existing = getApps().find((a) => a.name === 'notifysphere');
  const app = existing || initializeApp(state.config.firebase, 'notifysphere');
  state.firebase = messagingMod;
  state.messaging = messagingMod.getMessaging(app);
  return state.messaging;
}

async function getFcmToken() {
  const messaging = await loadMessaging();
  return state.firebase.getToken(messaging, {
    vapidKey: state.config.vapidKey,
    serviceWorkerRegistration: state.swReg,
  });
}

// ─── Registration ─────────────────────────────────────────────────────────────

async function buildBody(token) {
  const user = (await store.get('user')) || {};
  const tags = cleanTags((await store.get('tags')) || {});
  const anonymous = user.id === undefined || user.id === null || user.id === '';
  if (anonymous) tags.userType = 'anonymous';
  else if (tags.userType === 'anonymous') delete tags.userType;

  const device = browserInfo();
  let timezone = '';
  try {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    /* ignore */
  }

  const body = {
    token,
    type: 'WebPush',
    session_id: sessionId(),
    user: {
      userName: user.name,
      email: user.email,
      phone: user.phone,
      city: user.city,
      state: user.state,
      lat: user.lat,
      long: user.long,
      tags,
      sdk: `web-${SDK_VERSION}`,
      device_model: device.device_model,
      device_os: 'Web',
      device_version: device.device_version,
      timezone_id: timezone,
    },
  };
  if (!anonymous) body.applicationUserId = user.id;
  return JSON.parse(JSON.stringify(body)); // drop undefined fields
}

async function register(token, { force = false } = {}) {
  const body = await buildBody(token);
  const { session_id: _ignored, ...stable } = body;
  const hash = JSON.stringify(stable);
  const known = await store.get('subscriptionId');
  if (!force && known && hash === (await store.get('registeredHash'))) {
    log('registration unchanged, skipped');
    return known;
  }
  const data = await post(state.config.routes.users, body);
  if (!data || data.status === false || !data.subscription_id) {
    throw new Error(`notifySphere: registration failed${data && data.message ? `: ${data.message}` : ''}`);
  }
  await store.set('subscriptionId', data.subscription_id);
  await store.set('registeredHash', hash);
  log('registered, subscription_id', data.subscription_id);
  return data.subscription_id;
}

async function syncToken({ force = false } = {}) {
  const token = await getFcmToken();
  if (!token) throw new Error('notifySphere: could not get a push token');
  const changed = token !== (await store.get('token'));
  await store.set('token', token);
  return register(token, { force: force || changed });
}

async function detachSubscription(statusLabel) {
  const subscriptionId = await store.get('subscriptionId');
  if (subscriptionId) {
    try {
      await post(state.config.routes.logout, { subscription_id: subscriptionId });
    } catch (err) {
      warn(`${statusLabel}: could not reach the server`, err.message);
    }
  }
  await store.del('subscriptionId');
  await store.del('registeredHash');
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Set up the SDK. Never asks for permission by itself.
 * @param {object} options
 * @param {string} options.appId notifySphere App ID
 * @param {object} options.firebase Firebase web app config (apiKey, projectId, messagingSenderId, appId)
 * @param {string} options.vapidKey Firebase Cloud Messaging web push certificate (public key)
 * @param {string} [options.apiKey] Only for pages that are not public. Leave out on public websites.
 * @param {string} [options.serviceWorkerPath='/notifysphere-sw.js']
 * @param {string} [options.serviceWorkerScope='/']
 * @param {string} [options.apiBaseUrl]
 * @param {boolean} [options.debug=false]
 */
function init(options = {}) {
  const { appId, firebase, vapidKey } = options;
  if (!appId) throw new Error('notifySphere: appId is required');
  if (!firebase || !firebase.apiKey || !firebase.projectId || !firebase.messagingSenderId || !firebase.appId) {
    throw new Error('notifySphere: firebase config (apiKey, projectId, messagingSenderId, appId) is required');
  }
  if (!vapidKey) throw new Error('notifySphere: vapidKey is required');

  state.debug = Boolean(options.debug);
  const cfg = {
    appId: String(appId),
    firebase,
    vapidKey,
    apiKey: options.apiKey ? String(options.apiKey) : '',
    apiBaseUrl: options.apiBaseUrl || DEFAULT_API_BASE,
    serviceWorkerPath: options.serviceWorkerPath || '/notifysphere-sw.js',
    serviceWorkerScope: options.serviceWorkerScope || '/',
  };
  if (!/^https:\/\//.test(cfg.apiBaseUrl) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?/.test(cfg.apiBaseUrl)) {
    throw new Error('notifySphere: apiBaseUrl must use https');
  }
  cfg.routes = routesFor(cfg);
  state.config = cfg;

  state.ready = (async () => {
    if (!isSupported()) {
      log('web push not supported in this browser or page (needs https)');
      return false;
    }
    state.swReg = await navigator.serviceWorker.register(cfg.serviceWorkerPath, {
      scope: cfg.serviceWorkerScope,
    });
    // The service worker reads this to report delivery and clicks.
    await store.set('config', {
      appId: cfg.appId,
      routes: cfg.routes,
      apiKey: cfg.apiKey || '',
      sdk: SDK_VERSION,
    });
    if (getPermission() === 'granted') {
      try {
        await syncToken();
      } catch (err) {
        warn('could not refresh the push token:', err.message);
      }
    }
    log('ready');
    return true;
  })();
  return state.ready;
}

/**
 * Ask for permission and subscribe. Call it from a click (browsers block prompts on page load).
 * @returns {Promise<string|null>} subscription_id, or null if the visitor said no
 */
async function subscribe() {
  requireInit();
  // Ask first, inside the click, before any await (Safari needs this).
  const permissionPromise =
    getPermission() === 'default' ? Notification.requestPermission() : Promise.resolve(getPermission());
  const ok = await state.ready;
  const permission = await permissionPromise;
  if (!ok || permission !== 'granted') {
    log('permission', permission);
    return null;
  }
  return syncToken();
}

/** Stop pushes to this browser. */
async function unsubscribe() {
  requireInit();
  await state.ready;
  await detachSubscription('unsubscribe');
  if (getPermission() === 'granted') {
    try {
      const messaging = await loadMessaging();
      await state.firebase.deleteToken(messaging);
    } catch (err) {
      warn('could not delete the push token:', err.message);
    }
  }
  await store.del('token');
  return true;
}

/**
 * Link this browser to your user. Call after login.
 * @param {{id: string|number, name?: string, email?: string, phone?: string, city?: string, state?: string, lat?: string, long?: string}} user
 */
async function identify(user) {
  requireInit();
  if (!user || user.id === undefined || user.id === null || user.id === '') {
    throw new Error('notifySphere: identify() needs user.id');
  }
  await state.ready;
  const prev = (await store.get('user')) || {};
  await store.set('user', { ...(String(prev.id) === String(user.id) ? prev : {}), ...user });
  const token = await store.get('token');
  if (token && getPermission() === 'granted') return register(token);
  return null;
}

/** Add or change tags (strings). Pass a value of null to remove a tag. */
async function setTags(tags) {
  requireInit();
  await state.ready;
  const merged = { ...((await store.get('tags')) || {}) };
  for (const [k, v] of Object.entries(tags || {})) {
    if (v === null || v === undefined) delete merged[k];
    else merged[k] = String(v);
  }
  await store.set('tags', merged);
  const token = await store.get('token');
  if (token && getPermission() === 'granted') return register(token);
  return null;
}

/** Detach this browser from the logged-in user. It keeps getting pushes as an anonymous visitor. */
async function logout() {
  requireInit();
  await state.ready;
  await detachSubscription('logout');
  await store.del('user');
  const token = await store.get('token');
  if (token && getPermission() === 'granted') return register(token, { force: true });
  return null;
}

async function getSubscriptionId() {
  try {
    if (state.ready) await state.ready;
    return (await store.get('subscriptionId')) || null;
  } catch {
    return null;
  }
}

/**
 * A small "Get notified?" card. Shows only when the browser has not been asked yet.
 * The real browser prompt opens only after the visitor clicks Allow.
 * @returns {Promise<string|null>}
 */
function showPrompt(opts = {}) {
  requireInit();
  const o = {
    title: 'Get notified',
    message: 'Allow notifications to hear about updates.',
    allowText: 'Allow',
    laterText: 'Not now',
    remindAfterDays: 3,
    ...opts,
  };
  if (!isSupported() || getPermission() !== 'default') return Promise.resolve(null);
  try {
    const later = Number(localStorage.getItem(PROMPT_LATER_KEY) || 0);
    if (later && Date.now() - later < o.remindAfterDays * 86400000) return Promise.resolve(null);
  } catch {
    /* storage blocked */
  }
  if (document.getElementById('ns-prompt')) return Promise.resolve(null);

  return new Promise((resolve) => {
    const card = document.createElement('div');
    card.id = 'ns-prompt';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', o.title);
    card.style.cssText =
      'position:fixed;z-index:2147483000;right:16px;bottom:16px;max-width:320px;padding:16px;' +
      'background:#fff;color:#111;border-radius:12px;box-shadow:0 8px 30px rgba(0,0,0,.18);' +
      'font:14px/1.4 system-ui,-apple-system,Segoe UI,Roboto,sans-serif';
    const h = document.createElement('div');
    h.style.cssText = 'font-weight:600;margin-bottom:4px';
    h.textContent = o.title;
    const p = document.createElement('div');
    p.style.cssText = 'color:#444;margin-bottom:12px';
    p.textContent = o.message;
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end';
    const later = document.createElement('button');
    later.type = 'button';
    later.textContent = o.laterText;
    later.style.cssText = 'padding:8px 12px;border:0;background:transparent;color:#444;cursor:pointer;font:inherit';
    const allow = document.createElement('button');
    allow.type = 'button';
    allow.textContent = o.allowText;
    allow.style.cssText =
      'padding:8px 14px;border:0;border-radius:8px;background:#2563eb;color:#fff;cursor:pointer;font:inherit';
    row.append(later, allow);
    card.append(h, p, row);
    document.body.appendChild(card);

    later.addEventListener('click', () => {
      try {
        localStorage.setItem(PROMPT_LATER_KEY, String(Date.now()));
      } catch {
        /* ignore */
      }
      card.remove();
      resolve(null);
    });
    allow.addEventListener('click', () => {
      card.remove();
      subscribe().then(resolve, (err) => {
        warn('subscribe failed:', err.message);
        resolve(null);
      });
    });
  });
}

const NotifySphere = {
  version: SDK_VERSION,
  init,
  isSupported,
  getPermission,
  subscribe,
  unsubscribe,
  identify,
  setTags,
  logout,
  getSubscriptionId,
  showPrompt,
};


window.NotifySphere = NotifySphere;
})();
