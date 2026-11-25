/*!
 * notifySphere web push service worker
 * Put this file at the root of your site (https://yoursite.com/notifysphere-sw.js).
 * Already have a service worker? Add: importScripts('/notifysphere-sw.js');
 *
 * Shows the notification (title, body, icon, image, up to 2 buttons), reports delivery,
 * and on click reports the click (with the button id) and opens the URL.
 */
/* eslint-env serviceworker */

var NS_SW_VERSION = '0.1.0';
var NS_DB = 'notifysphere';
var NS_STORE = 'kv';

function nsIdbGet(key) {
  return new Promise(function (resolve) {
    var req;
    try {
      req = indexedDB.open(NS_DB, 1);
    } catch (e) {
      resolve(undefined);
      return;
    }
    req.onupgradeneeded = function () {
      req.result.createObjectStore(NS_STORE);
    };
    req.onerror = function () {
      resolve(undefined);
    };
    req.onsuccess = function () {
      var db = req.result;
      try {
        var get = db.transaction(NS_STORE, 'readonly').objectStore(NS_STORE).get(key);
        get.onsuccess = function () {
          db.close();
          resolve(get.result);
        };
        get.onerror = function () {
          db.close();
          resolve(undefined);
        };
      } catch (e) {
        db.close();
        resolve(undefined);
      }
    };
  });
}

/** Only http(s) URLs may be opened. Relative URLs resolve against the site. */
function nsSafeUrl(value, base) {
  if (!value) return '';
  try {
    var u = new URL(String(value).trim(), base);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : '';
  } catch (e) {
    return '';
  }
}

function nsHttps(value) {
  var v = String(value || '').trim();
  return /^https:\/\//i.test(v) ? v : '';
}

function nsParseJson(value, fallback) {
  if (value && typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch (e) {
    return fallback;
  }
}

/**
 * Turn an FCM web push payload into showNotification() arguments.
 * FCM sends { data: {...}, notification?: {...}, fcmMessageId, from }.
 */
function nsBuildNotification(raw, base) {
  raw = raw && typeof raw === 'object' ? raw : {};
  var data = raw.data && typeof raw.data === 'object' ? raw.data : {};
  var n = raw.notification && typeof raw.notification === 'object' ? raw.notification : {};
  var extra = nsParseJson(data.additionalData, {}) || {};

  var buttons = nsParseJson(data.actionButtons, null);
  var actions = [];
  if (Array.isArray(buttons)) {
    buttons.forEach(function (b) {
      if (b && b.id) actions.push({ action: String(b.id).slice(0, 200), title: String(b.label || b.id) });
    });
  } else if (Array.isArray(n.actions)) {
    n.actions.forEach(function (a) {
      if (a && a.action) actions.push({ action: String(a.action), title: String(a.title || a.action) });
    });
  }
  actions = actions.slice(0, 2);

  var url =
    nsSafeUrl(data.url, base) ||
    nsSafeUrl(extra.url, base) ||
    nsSafeUrl(n.click_action, base) ||
    nsSafeUrl(raw.fcmOptions && raw.fcmOptions.link, base) ||
    '';

  var title = String(data.title || n.title || '');
  var options = {
    body: String(data.body || n.body || ''),
    tag: data.notification_id ? 'ns-' + data.notification_id : undefined,
    data: {
      notification_id: data.notification_id ? String(data.notification_id) : '',
      url: url,
    },
  };
  var icon = nsHttps(n.icon) || nsHttps(data.largeIcon) || nsHttps(data.smallIcon);
  var image = nsHttps(n.image) || nsHttps(data.imageUrl);
  if (icon) options.icon = icon;
  if (image) options.image = image;
  if (actions.length) options.actions = actions;
  return { title: title, options: options };
}

/** Which URL a click opens: a button whose id is a URL, else the notification URL, else the site. */
function nsClickUrl(action, data, base) {
  var fromAction = /^https?:\/\//i.test(action || '') ? nsSafeUrl(action, base) : '';
  return fromAction || nsSafeUrl(data && data.url, base) || base;
}

function nsReport(kind, notificationId, actionId) {
  if (!notificationId) return Promise.resolve();
  return Promise.all([nsIdbGet('config'), nsIdbGet('subscriptionId')]).then(function (r) {
    var config = r[0];
    var subscriptionId = r[1];
    if (!config || !config.routes || !subscriptionId) return;
    var url = kind === 'click' ? config.routes.click : config.routes.delivery;
    if (!/^https:\/\//.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(url)) return;
    var body = { notification_id: notificationId, subscription_id: subscriptionId };
    if (kind === 'click') {
      body.onPressStatus = 1;
      if (actionId) body.action_id = actionId;
    } else {
      body.onDeliveredStatus = 1;
    }
    var headers = { 'Content-Type': 'application/json' };
    if (config.apiKey) headers.Authorization = 'Bearer ' + config.apiKey;
    return fetch(url, { method: 'POST', headers: headers, body: JSON.stringify(body) }).catch(function () {
      /* offline: nothing to do */
    });
  });
}

self.addEventListener('install', function () {
  self.skipWaiting();
});

self.addEventListener('activate', function (event) {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', function (event) {
  var raw = {};
  if (event.data) {
    try {
      raw = event.data.json();
    } catch (e) {
      raw = { data: { body: event.data.text() } };
    }
  }
  var base = self.registration.scope;
  var built = nsBuildNotification(raw, base);
  event.waitUntil(
    self.registration
      .showNotification(built.title || new URL(base).hostname, built.options)
      .then(function () {
        return nsReport('delivery', built.options.data.notification_id);
      })
  );
});

self.addEventListener('notificationclick', function (event) {
  var data = event.notification.data || {};
  var action = event.action || '';
  var base = self.registration.scope;
  var target = nsClickUrl(action, data, base);
  event.notification.close();
  event.waitUntil(
    Promise.all([
      nsReport('click', data.notification_id, action),
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
        for (var i = 0; i < list.length; i++) {
          if (list[i].url === target && 'focus' in list[i]) return list[i].focus();
        }
        return self.clients.openWindow ? self.clients.openWindow(target) : undefined;
      }),
    ])
  );
});

