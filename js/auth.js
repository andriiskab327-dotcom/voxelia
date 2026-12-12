/* Voxelia — real accounts through Firebase Authentication:
   sign up with email + password (confirmation email), log in, forgot password, Google sign-in, log out.
   Passwords never reach our code's storage or our server — Firebase keeps them (hashed).
   The email is confirmed with Firebase's link (our own email text, set in the Firebase project); the link
   comes back to this page (?mode=verifyEmail&oobCode=…) and is applied here, same for password resets.
   Data: js/fsapi.js (Cloud Firestore) → window.VXApi(path, opts), the same answers the old /api/* gave.
   Talks to ui.js through window.VXAuth and the 'vxauth' event: detail = { name, verified, google } or null. */
import { makeApi } from './fsapi.js';
const V = '13.4.0';
const cfg = window.VX_FIREBASE;

function emit(user) {
  window.VXAuth.user = user;
  window.dispatchEvent(new CustomEvent('vxauth', { detail: user }));
}

if (!cfg || !cfg.apiKey) {
  window.VXAuth = null; // demo sign-in stays
} else {
  const app = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`);
  const A = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-auth.js`);
  const fb = app.initializeApp(cfg);
  const auth = A.getAuth(fb);
  auth.useDeviceLanguage();
  try { window.VXApi = await makeApi(fb, auth); } catch (e) { console.warn('voxelia: database unavailable', e); }
  const google = new A.GoogleAuthProvider();
  google.setCustomParameters({ prompt: 'select_account' });

  const view = (u) => (u ? {
    name: u.displayName || (u.email || '').split('@')[0] || 'Pixel fan',
    verified: !!u.emailVerified,
    google: u.providerData.some((p) => p.providerId === 'google.com'),
  } : null);
  // after the confirmation link, come back to the site
  const back = () => ({ url: location.origin + location.pathname, handleCodeInApp: false });

  // human messages for Firebase error codes (never echo the raw error)
  const MSG = {
    'auth/email-already-in-use': 'This email already has an account — log in instead.',
    'auth/invalid-email': 'That email doesn\'t look right.',
    'auth/weak-password': 'Use at least 8 characters.',
    'auth/missing-password': 'Enter your password.',
    'auth/invalid-credential': 'Wrong email or password.',
    'auth/wrong-password': 'Wrong email or password.',
    'auth/user-not-found': 'Wrong email or password.',
    'auth/too-many-requests': 'Too many attempts. Wait a few minutes and try again.',
    'auth/popup-closed-by-user': 'Google sign-in was closed.',
    'auth/cancelled-popup-request': 'Google sign-in was closed.',
    'auth/popup-blocked': 'Your browser blocked the Google window — allow pop-ups for this site.',
    'auth/network-request-failed': 'No connection. Check your internet and try again.',
    'auth/unauthorized-domain': 'Sign-in isn\'t enabled for this address yet.',
    'auth/operation-not-allowed': 'This sign-in method isn\'t switched on yet.',
    'auth/requires-recent-login': 'For safety, log out, log in again and repeat.',
  };
  const human = (e) => MSG[e && e.code] || 'Something went wrong. Please try again.';
  const run = async (fn) => { try { return { ok: true, value: await fn() }; } catch (e) { return { ok: false, error: human(e), code: e && e.code }; } };

  window.VXAuth = {
    user: null,
    async signUp(name, email, password) {
      if ((password || '').length < 8) return { ok: false, error: 'Use at least 8 characters.' };
      return run(async () => {
        const c = await A.createUserWithEmailAndPassword(auth, email, password);
        if (name) await A.updateProfile(c.user, { displayName: name.slice(0, 40) });
        await A.sendEmailVerification(c.user, back()).catch(() => {});
        emit(view(c.user));
      });
    },
    logIn: (email, password) => run(() => A.signInWithEmailAndPassword(auth, email, password)),
    google: () => run(() => A.signInWithPopup(auth, google)),
    // same answer whether or not the email exists, so nobody can probe which emails have accounts
    reset: async (email) => { const r = await run(() => A.sendPasswordResetEmail(auth, email, back())); return r.code === 'auth/invalid-email' || r.code === 'auth/missing-email' ? r : { ok: true }; },
    // ID token for our own server (/api/*): proves who is calling
    token: () => (auth.currentUser ? auth.currentUser.getIdToken() : Promise.resolve(null)),
    logOut: () => run(() => A.signOut(auth)),
    // email confirmation link: send (again) / check whether it was opened (in this or another tab / device)
    sendVerify: () => run(() => A.sendEmailVerification(auth.currentUser, back())),
    async checkVerified() {
      const u = auth.currentUser;
      if (!u) return false;
      await u.reload().catch(() => {});
      if (u.emailVerified) await u.getIdToken(true).catch(() => {});
      return !!u.emailVerified;
    },
    // set a new password from the reset link
    confirmReset: (code, pass) => run(() => A.confirmPasswordReset(auth, code, pass)),
    // remove the login itself (Firebase asks for a recent sign-in: then the person logs in again and repeats)
    deleteMe: () => run(() => A.deleteUser(auth.currentUser)),
  };
  // links from our emails land here: ?mode=verifyEmail|resetPassword|recoverEmail&oobCode=…
  const q = new URLSearchParams(location.search), mode = q.get('mode'), code = q.get('oobCode');
  if (mode && code) {
    history.replaceState(null, '', location.pathname); // the code is single-use: don't keep it in the address bar
    if (mode === 'resetPassword') {
      const r = await run(() => A.verifyPasswordResetCode(auth, code));
      window.VXAuth.pendingAction = r.ok ? { mode, code, email: r.value } : { mode: 'bad' };
    } else {
      const r = await run(() => A.applyActionCode(auth, code));
      window.VXAuth.pendingAction = r.ok ? { mode } : { mode: 'bad' };
      if (r.ok && auth.currentUser) { await auth.currentUser.reload().catch(() => {}); await auth.currentUser.getIdToken(true).catch(() => {}); }
    }
  }
  A.onAuthStateChanged(auth, (u) => emit(view(u)));
}
window.VXAuthReady = true;
window.dispatchEvent(new Event('vxauth-ready'));
