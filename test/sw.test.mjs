import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Run the service worker as a classic script with a stub `self`.
const code = readFileSync(new URL('../src/notifysphere-sw.js', import.meta.url), 'utf8');
const sandbox = { self: { addEventListener() {}, registration: { scope: 'https://site.test/' } }, URL };
vm.runInNewContext(code, sandbox);
const { nsBuildNotification, nsClickUrl, nsSafeUrl } = sandbox;
const BASE = 'https://site.test/';

test('builds notification from FCM data + webpush notification', () => {
  const raw = {
    data: {
      title: 'Hi',
      body: 'Body',
      notification_id: 'n1',
      imageUrl: 'https://img.test/a.png',
      largeIcon: 'https://img.test/icon.png',
      actionButtons: JSON.stringify([
        { id: 'https://site.test/offer', label: 'Open offer' },
        { id: 'later', label: 'Later' },
        { id: 'third', label: 'Third' },
      ]),
      url: 'https://site.test/offer',
    },
    notification: { title: 'ignored', body: 'ignored' },
  };
  const { title, options } = nsBuildNotification(raw, BASE);
  assert.equal(title, 'Hi');
  assert.equal(options.body, 'Body');
  assert.equal(options.image, 'https://img.test/a.png');
  assert.equal(options.icon, 'https://img.test/icon.png');
  assert.equal(options.actions.length, 2);
  assert.equal(JSON.stringify(options.actions[1]), JSON.stringify({ action: 'later', title: 'Later' }));
  assert.equal(options.data.notification_id, 'n1');
  assert.equal(options.data.url, 'https://site.test/offer');
  assert.equal(options.tag, 'ns-n1');
});

test('falls back to the notification block (STAGING has no data title)', () => {
  const { title, options } = nsBuildNotification({ notification: { title: 'T', body: 'B', icon: 'http://insecure/x.png' } }, BASE);
  assert.equal(title, 'T');
  assert.equal(options.body, 'B');
  assert.equal(options.icon, undefined, 'non-https icon dropped');
});

test('click URL: URL button wins, then notification url, then site', () => {
  assert.equal(nsClickUrl('https://a.test/x', { url: 'https://b.test/' }, BASE), 'https://a.test/x');
  assert.equal(nsClickUrl('later', { url: 'https://b.test/' }, BASE), 'https://b.test/');
  assert.equal(nsClickUrl('', {}, BASE), BASE);
});

test('never opens javascript: or data: URLs', () => {
  assert.equal(nsSafeUrl('javascript:alert(1)', BASE), '');
  assert.equal(nsSafeUrl('data:text/html,x', BASE), '');
  assert.equal(nsClickUrl('', { url: 'javascript:alert(1)' }, BASE), BASE);
  assert.equal(nsSafeUrl('/pricing', BASE), 'https://site.test/pricing');
});

test('bad payloads do not throw', () => {
  assert.doesNotThrow(() => nsBuildNotification(null, BASE));
  assert.doesNotThrow(() => nsBuildNotification({ data: { actionButtons: '{bad json' } }, BASE));
});
