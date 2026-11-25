// Copy to demo/config.local.js (gitignored) and fill in.
// Firebase: Project settings > General > Your apps > Web app (config)
//           Project settings > Cloud Messaging > Web Push certificates (key pair = vapidKey)
// The Firebase project must be the one whose service account JSON is uploaded to your notifySphere app.
// Do NOT put your notifySphere API key here: it can send pushes. The SDK works without it.
export default {
  appId: 'YOUR_NOTIFYSPHERE_APP_ID',
  vapidKey: 'YOUR_FIREBASE_WEB_PUSH_PUBLIC_KEY',
  firebase: {
    apiKey: 'YOUR_FIREBASE_WEB_API_KEY',
    authDomain: 'your-project.firebaseapp.com',
    projectId: 'your-project',
    messagingSenderId: '000000000000',
    appId: '1:000000000000:web:0000000000000000',
  },
};
