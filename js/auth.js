/* Voxelia — real accounts through Firebase Authentication:
   sign up with email + password (confirmation email), log in, forgot password, Google sign-in, log out.
   Passwords never reach our code's storage or our server — Firebase keeps them (hashed).
   The email is confirmed with a 6-digit code from our server (/api/code), not with Firebase's link.
   Talks to ui.js through window.VXAuth and the 'vxauth' event: detail = { name, verified, google } or null. */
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
  const auth = A.getAuth(app.initializeApp(cfg));
  auth.useDeviceLanguage();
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
        await c.user.getIdToken(true); // so the server sees the name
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
    // remove the login itself (Firebase asks for a recent sign-in: then the person logs in again and repeats)
    deleteMe: () => run(() => A.deleteUser(auth.currentUser)),
  };
  A.onAuthStateChanged(auth, (u) => emit(view(u)));
}
window.dispatchEvent(new Event('vxauth-ready'));
