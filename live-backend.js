/*
 * Petite couche d'accès à la base en temps réel du mode soirée.
 * En production : Firebase (Realtime Database + connexion anonyme).
 * Pour les tests locaux, window.SWAPIT_MOCK_URL permet de brancher un faux serveur.
 */
import { firebaseConfig } from "./firebase-config.js";

export async function connectBackend() {
  if (window.SWAPIT_MOCK_URL) {
    const { connectMock } = await import("./mock-backend.js");
    return connectMock(window.SWAPIT_MOCK_URL);
  }
  if (!firebaseConfig) {
    throw new Error("Le mode soirée n'est pas encore configuré.");
  }

  const fb = await import("./vendor/firebase.js");
  const app = fb.initializeApp(firebaseConfig);
  const auth = fb.getAuth(app);

  // ?test : session par onglet (pour tester plusieurs « téléphones » dans un même navigateur)
  const perTab = new URLSearchParams(location.search).has("test");
  await fb.setPersistence(auth, perTab ? fb.browserSessionPersistence : fb.browserLocalPersistence);

  await auth.authStateReady(); // attend la session éventuellement déjà ouverte
  const user = auth.currentUser || (await fb.signInAnonymously(auth)).user;
  const db = fb.getDatabase(app);

  let offset = 0;
  fb.onValue(fb.ref(db, ".info/serverTimeOffset"), snap => { offset = snap.val() || 0; });

  return {
    uid: user.uid,
    onValue(path, cb) {
      return fb.onValue(fb.ref(db, path), snap => cb(snap.val()), () => cb(null));
    },
    async get(path) {
      return (await fb.get(fb.ref(db, path))).val();
    },
    set: (path, value) => fb.set(fb.ref(db, path), value),
    update: (path, value) => fb.update(fb.ref(db, path), value),
    remove: path => fb.remove(fb.ref(db, path)),
    serverTimestamp: () => fb.serverTimestamp(),
    serverNow: () => Date.now() + offset
  };
}
