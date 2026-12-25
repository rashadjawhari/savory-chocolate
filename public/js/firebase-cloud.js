// Cloud Firestore & Firebase Authentication adapter for SAVORY static deployments.
// Lazy-loads the modular Firebase Web SDK v11 only when running outside Express (/api/*),
// keeping local Node/SQLite fast and zero-dependency while syncing cloud sites live.
import { CAKE_GROUPS } from './cake-groups.js';
import { parsePromoCodes } from './promo.js';
import { numberPrefix, shownNumber } from './order-number.js';

export const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyALJI9iRgOTGdyMHvyFOHzg5he5Sl25P90',
  authDomain: 'savory-962f3.firebaseapp.com',
  projectId: 'savory-962f3',
  storageBucket: 'savory-962f3.firebasestorage.app',
  messagingSenderId: '364204889071',
  appId: '1:364204889071:web:02e086f49a973f9236dc1a',
  measurementId: 'G-GPXPY34T9Q',
};

const SDK_BASE = 'https://www.gstatic.com/firebasejs/11.10.0';
let sdkPromise = null;
let firestoreBlocked = false;

export function isCloudUnavailableError(err) {
  const code = String(err?.code || '').toLowerCase();
  const msg = String(err?.message || '').toLowerCase();
  return (
    code.includes('failed-precondition')
    || code.includes('unavailable')
    || code.includes('unimplemented')
    || code.includes('not-found')
    || msg.includes('cloud firestore api')
    || msg.includes('database (default) does not exist')
  );
}

async function getSdk() {
  if (typeof window === 'undefined') {
    throw Object.assign(new Error('Firebase Web SDK requires a browser environment.'), { code: 'unavailable' });
  }
  if (!sdkPromise) {
    sdkPromise = (async () => {
      const [appMod, authMod, fsMod] = await Promise.all([
        import(`${SDK_BASE}/firebase-app.js`),
        import(`${SDK_BASE}/firebase-auth.js`),
        import(`${SDK_BASE}/firebase-firestore.js`),
      ]);
      const app = appMod.getApps().length ? appMod.getApps()[0] : appMod.initializeApp(FIREBASE_CONFIG);
      const auth = authMod.getAuth(app);
      const db = fsMod.getFirestore(app);
      return { app, auth, db, authMod, fsMod };
    })().catch((err) => {
      sdkPromise = null;
      throw err;
    });
  }
  return sdkPromise;
}

export function normalizeAdminEmail(usernameOrEmail) {
  const raw = String(usernameOrEmail || '').trim();
  if (!raw) return '';
  return raw.includes('@') ? raw : `${raw}@admin.savory-chocolate.com`;
}

export function extractCatalogPayload(state) {
  return {
    branches: state.branches || [],
    menu_items: state.menu_items || [],
    offers: state.offers || [],
    onboarding_slides: state.onboarding_slides || [],
    cake_groups: CAKE_GROUPS,
    cake_options: state.cake_options || [],
    gallery_images: state.gallery_images || [],
    reviews: state.reviews || [],
    faqs: state.faqs || [],
    updated_at: new Date().toISOString(),
  };
}

export function splitSettings(settings = {}) {
  const pub = { ...settings };
  const promoCodes = String(pub.promo_codes ?? '');
  delete pub.promo_codes;
  return { pub, promoCodes };
}

export async function cloudFetchPublicState() {
  if (firestoreBlocked) return null;
  try {
    const { db, fsMod } = await getSdk();
    const { doc, getDoc } = fsMod;
    const [settingsSnap, catalogSnap] = await Promise.all([
      getDoc(doc(db, 'site', 'public_settings')),
      getDoc(doc(db, 'site', 'catalog')),
    ]);
    if (!settingsSnap.exists() && !catalogSnap.exists()) return null;
    return {
      settings: settingsSnap.exists() ? settingsSnap.data() : null,
      catalog: catalogSnap.exists() ? catalogSnap.data() : null,
    };
  } catch (err) {
    if (isCloudUnavailableError(err)) firestoreBlocked = true;
    return null;
  }
}

export async function cloudLookupPromo(code) {
  const upper = String(code || '').trim().toUpperCase();
  if (!upper || firestoreBlocked) return null;
  try {
    const { db, fsMod } = await getSdk();
    const { doc, getDoc } = fsMod;
    const snap = await getDoc(doc(db, 'promos', upper));
    if (!snap.exists()) return { exists: false };
    const d = snap.data();
    if (d.active === false) return { exists: false };
    return { exists: true, code: upper, percent: Number(d.percent) || 0 };
  } catch (err) {
    if (isCloudUnavailableError(err)) firestoreBlocked = true;
    return null;
  }
}

export async function cloudLookupOrderTracking(code) {
  const clean = String(code || '').trim().toUpperCase();
  if (!clean || firestoreBlocked) return null;
  try {
    const { db, fsMod } = await getSdk();
    const { doc, getDoc } = fsMod;
    const snap = await getDoc(doc(db, 'order_tracking', clean));
    return snap.exists() ? snap.data() : null;
  } catch (err) {
    if (isCloudUnavailableError(err)) firestoreBlocked = true;
    return null;
  }
}

const SAVE_TIMEOUT_MS = 8000;

// Saves an order and puts its number (ALEY.7) in order.order_code; true only when Firestore confirmed it.
// It always tries, even if an earlier read failed,
// and gives up after a few seconds: on a bad connection Firestore would otherwise wait forever.
export async function cloudSubmitOrder(order, write = writeOrder) {
  const timedOut = Symbol('timeout');
  for (let attempt = 1; attempt <= 2; attempt++) {
    let timer;
    try {
      const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(timedOut), SAVE_TIMEOUT_MS); });
      const result = await Promise.race([write(order), timeout]);
      if (result !== timedOut) {
        if (result) order.order_code = result;
        return true;
      }
      console.error(`Order ${order.code}: saving timed out.`);
      return false; // the first try may still land, so don't send a second copy
    } catch (err) {
      console.error(`Order ${order.code}: saving failed (try ${attempt}).`, err);
    } finally {
      clearTimeout(timer);
    }
  }
  return false;
}

async function writeOrder({ whatsapp_url: _link, ...order }) { // the link repeats the whole order, so it isn't stored
  const { db, fsMod } = await getSdk();
  return saveOrderDocs(db, fsMod, order);
}

const NUMBER_TIMEOUT_MS = 4000; // half of SAVE_TIMEOUT_MS, so there is time left to save without a number
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// Saves the order under its branch's next number and returns that number. The order matters more than
// the number: if none can be taken, for any reason, the order is saved with its random code instead.
// It can't be saved twice, because both ways write the same document and customers can't change a saved order.
export async function saveOrderDocs(db, fsMod, order, { wait = pause, numberTimeout = NUMBER_TIMEOUT_MS } = {}) {
  const { doc, getDoc, writeBatch } = fsMod;
  const prefix = numberPrefix(order.branch);
  if (prefix) {
    let timer;
    try {
      return await Promise.race([
        saveWithNumber(db, fsMod, order, prefix, wait),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Taking a number took too long.')), numberTimeout); }),
      ]);
    } catch (err) {
      console.error(`Order ${order.code}: no ${prefix} number, saving it with its code.`, err);
    } finally {
      clearTimeout(timer);
    }
  }
  try {
    const batch = writeBatch(db);
    setOrderDocs(batch, db, doc, { ...order, order_code: order.code });
    await batch.commit();
    return order.code;
  } catch (err) {
    // Refused because the first way did arrive after all? Then the order is saved, and has its number.
    const saved = await getDoc(doc(db, 'order_tracking', order.code)).catch(() => null);
    if (saved?.exists()) return shownNumber(saved.data());
    throw err;
  }
}

// The counter, the number and the order are written together, so no number is skipped or used twice
// (firestore.rules checks this too).
async function saveWithNumber(db, { doc, runTransaction }, order, prefix, wait) {
  for (let attempt = 1; ; attempt++) {
    let counterRead = false;
    try {
      return await runTransaction(db, async (tx) => {
        const counterRef = doc(db, 'order_counters', prefix);
        const [counter, earlier] = await Promise.all([tx.get(counterRef), tx.get(doc(db, 'order_tracking', order.code))]);
        counterRead = true;
        if (earlier.exists()) return shownNumber(earlier.data()); // an earlier try did arrive
        const last = (counter.exists() ? counter.data().last : 0) + 1;
        const number = `${prefix}.${last}`;
        tx.set(counterRef, { last }); // public, so it must not hold the order's code
        tx.set(doc(db, 'order_numbers', number), { code: order.code });
        setOrderDocs(tx, db, doc, { ...order, order_code: number });
        return number;
      });
    } catch (err) {
      // Refused after reading the counter: another customer took this number at the same moment, so try the next one.
      // Refused while reading it: the new firestore.rules are not published yet.
      const taken = counterRead && String(err?.code || '').includes('permission-denied');
      if (!taken || attempt === 8) throw err;
      await wait(50 + Math.random() * 100 * attempt); // each customer waits a different time
    }
  }
}

// `writer` is a transaction or a batch.
function setOrderDocs(writer, db, doc, order) {
  const normItems = (order.items || []).map((it) => ({
    name: String(it.name || ''),
    unit_price_cents: Math.max(0, Math.round(Number(it.unit_price_cents) || 0)),
    quantity: Math.max(1, Math.round(Number(it.quantity) || 1)),
    details: it.details || {},
  }));
  // The database refuses the whole order over a badly typed email, which is optional; the WhatsApp message keeps it.
  const email = String(order.customer_email || '');
  const fullDoc = {
    ...order,
    customer_email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : '',
    id: order.code,
    delivery_fee_cents: Math.max(0, Math.round(Number(order.delivery_fee_cents) || 0)),
    discount_cents: Math.max(0, Math.round(Number(order.discount_cents) || 0)),
    total_cents: Math.max(0, Math.round(Number(order.total_cents) || 0)),
    items: normItems,
  };
  const firstName = String(order.customer_name || '').trim().split(/\s+/)[0] || 'Guest';
  const trackDoc = {
    code: order.code,
    order_code: order.order_code,
    type: order.type,
    status: order.status || 'new',
    customer_first_name: firstName.slice(0, 60),
    branch: order.branch || '',
    fulfillment: order.fulfillment || 'pickup',
    pickup_date: order.pickup_date || '',
    pickup_time: order.pickup_time || '',
    delivery_fee_cents: fullDoc.delivery_fee_cents,
    total_cents: fullDoc.total_cents,
    promo_code: order.promo_code || '',
    discount_cents: fullDoc.discount_cents,
    items: normItems,
    created_at: order.created_at || new Date().toISOString(),
  };
  writer.set(doc(db, 'orders', order.code), fullDoc);
  writer.set(doc(db, 'order_tracking', order.code), trackDoc);
}

export async function cloudSubmitMessage(msg) {
  if (firestoreBlocked) return false;
  try {
    const { db, fsMod } = await getSdk();
    const { collection, addDoc } = fsMod;
    await addDoc(collection(db, 'messages'), {
      name: String(msg.name || '').trim(),
      email: String(msg.email || '').trim(),
      phone: String(msg.phone || '').trim(),
      message: String(msg.message || '').trim(),
      is_read: 0,
      created_at: msg.created_at || new Date().toISOString(),
    });
    return true;
  } catch (err) {
    if (isCloudUnavailableError(err)) firestoreBlocked = true;
    return false;
  }
}

async function verifyAdminDoc(db, fsMod, user) {
  if (!user || firestoreBlocked) return { ok: true, firestoreOnline: false };
  const { doc, getDoc, setDoc } = fsMod;
  try {
    const ref = doc(db, 'admins', user.uid);
    const snap = await getDoc(ref);
    if (snap.exists()) return { ok: true, firestoreOnline: true };
    if (user.uid === 'savory-admin-1') {
      await setDoc(ref, {
        role: 'admin',
        email: user.email || '',
        username: (user.email || '').split('@')[0] || 'savory',
        created_at: new Date().toISOString(),
      });
      return { ok: true, firestoreOnline: true };
    }
    return { ok: false, firestoreOnline: true };
  } catch (err) {
    if (isCloudUnavailableError(err)) {
      firestoreBlocked = true;
      return { ok: true, firestoreOnline: false };
    }
    return { ok: false, firestoreOnline: true };
  }
}

function mapAuthError(err, fallback = 'Authentication failed.') {
  const code = String(err?.code || '').toLowerCase();
  if (
    code.includes('invalid-credential')
    || code.includes('wrong-password')
    || code.includes('user-not-found')
    || code.includes('invalid-email')
  ) {
    const out = new Error('Wrong username or password.');
    out.status = 401;
    out.isAuthRejection = true;
    return out;
  }
  if (code.includes('too-many-requests')) {
    const out = new Error('Too many failed sign-in attempts. Please wait a minute and try again.');
    out.status = 429;
    out.isAuthRejection = true;
    return out;
  }
  if (code.includes('weak-password')) {
    const out = new Error('Password must be at least 8 characters.');
    out.status = 400;
    out.isAuthRejection = true;
    return out;
  }
  return err instanceof Error ? err : new Error(fallback);
}

export async function cloudAdminLogin(usernameOrEmail, password) {
  const email = normalizeAdminEmail(usernameOrEmail);
  if (!email) throw Object.assign(new Error('Username or email is required.'), { status: 400, isAuthRejection: true });
  const { auth, db, authMod, fsMod } = await getSdk();
  let cred;
  try {
    cred = await authMod.signInWithEmailAndPassword(auth, email, password);
  } catch (err) {
    throw mapAuthError(err);
  }
  const check = await verifyAdminDoc(db, fsMod, cred.user);
  if (!check.ok) {
    await authMod.signOut(auth);
    throw Object.assign(new Error('This account is not listed in SAVORY admins.'), { status: 403, isAuthRejection: true });
  }
  return {
    admin: {
      uid: cred.user.uid,
      username: cred.user.email?.endsWith('@admin.savory-chocolate.com')
        ? cred.user.email.split('@')[0]
        : (cred.user.email || usernameOrEmail),
      email: cred.user.email || '',
    },
    firestoreOnline: check.firestoreOnline,
  };
}

export async function cloudAdminStatus() {
  const { auth, db, fsMod } = await getSdk();
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) return { admin: null, firestoreOnline: !firestoreBlocked };
  const check = await verifyAdminDoc(db, fsMod, user);
  if (!check.ok) return { admin: null, firestoreOnline: check.firestoreOnline };
  return {
    admin: {
      uid: user.uid,
      username: user.email?.endsWith('@admin.savory-chocolate.com')
        ? user.email.split('@')[0]
        : (user.email || 'Admin'),
      email: user.email || '',
    },
    firestoreOnline: check.firestoreOnline,
  };
}

export async function cloudAdminLogout() {
  const { auth, authMod } = await getSdk();
  await authMod.signOut(auth);
}

export async function cloudChangePassword(currentPassword, newPassword) {
  const { auth, authMod } = await getSdk();
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user || !user.email) throw Object.assign(new Error('Please log in again before changing your password.'), { status: 401 });
  try {
    const cred = authMod.EmailAuthProvider.credential(user.email, currentPassword);
    await authMod.reauthenticateWithCredential(user, cred);
    await authMod.updatePassword(user, newPassword);
  } catch (err) {
    const mapped = mapAuthError(err, 'Could not update password.');
    if (mapped.status === 401) {
      mapped.message = 'Current password is wrong.';
      mapped.status = 400;
    }
    throw mapped;
  }
}

export async function cloudSeedIfEmpty(seedState) {
  if (firestoreBlocked || !seedState) return false;
  try {
    const { auth, db, fsMod } = await getSdk();
    if (!auth.currentUser) return false;
    const { doc, getDoc } = fsMod;
    const catSnap = await getDoc(doc(db, 'site', 'catalog'));
    if (catSnap.exists()) return true;
    await cloudAdminSaveCatalog(seedState);
    await cloudAdminSaveSettings(seedState.settings || {});
    return true;
  } catch (err) {
    if (isCloudUnavailableError(err)) firestoreBlocked = true;
    return false;
  }
}

export async function cloudAdminSaveCatalog(state) {
  if (firestoreBlocked) return false;
  try {
    const payload = extractCatalogPayload(state);
    const bytes = new Blob([JSON.stringify(payload)]).size;
    if (bytes > 950000) {
      throw Object.assign(new Error('Storage limit reached for uploaded photos. Remove unused photos or use /img/... paths or image URLs.'), { status: 400 });
    }
    const { db, fsMod } = await getSdk();
    const { doc, setDoc } = fsMod;
    await setDoc(doc(db, 'site', 'catalog'), payload);
    return true;
  } catch (err) {
    if (isCloudUnavailableError(err)) {
      firestoreBlocked = true;
      return false;
    }
    throw err;
  }
}

export async function cloudAdminGetSettings(fallbackSettings = {}) {
  if (firestoreBlocked) return null;
  try {
    const { db, fsMod } = await getSdk();
    const { doc, getDoc } = fsMod;
    const [pubSnap, privSnap] = await Promise.all([
      getDoc(doc(db, 'site', 'public_settings')),
      getDoc(doc(db, 'private', 'settings')),
    ]);
    if (!pubSnap.exists() && !privSnap.exists()) return null;
    return {
      ...fallbackSettings,
      ...(pubSnap.exists() ? pubSnap.data() : {}),
      ...(privSnap.exists() ? privSnap.data() : {}),
    };
  } catch (err) {
    if (isCloudUnavailableError(err)) firestoreBlocked = true;
    return null;
  }
}

export async function cloudAdminSaveSettings(allSettings) {
  if (firestoreBlocked) return false;
  try {
    const { db, fsMod } = await getSdk();
    const { doc, collection, getDocs, writeBatch } = fsMod;
    const { pub, promoCodes } = splitSettings(allSettings);
    const batch = writeBatch(db);
    batch.set(doc(db, 'site', 'public_settings'), pub);
    batch.set(doc(db, 'private', 'settings'), { promo_codes: promoCodes });

    // Sync individual /promos/{CODE} lookup docs so guests can verify single codes without listing all codes.
    const desired = parsePromoCodes(promoCodes);
    const existingPromos = await getDocs(collection(db, 'promos'));
    for (const snap of existingPromos.docs) {
      if (!desired.has(snap.id)) batch.delete(snap.ref);
    }
    for (const [code, percent] of desired.entries()) {
      batch.set(doc(db, 'promos', code), { code, percent, active: true });
    }
    await batch.commit();
    return true;
  } catch (err) {
    if (isCloudUnavailableError(err)) {
      firestoreBlocked = true;
      return false;
    }
    throw err;
  }
}

export async function cloudAdminListOrders() {
  if (firestoreBlocked) return null;
  try {
    const { db, fsMod } = await getSdk();
    const { collection, getDocs, query, orderBy } = fsMod;
    const snap = await getDocs(query(collection(db, 'orders'), orderBy('created_at', 'desc')));
    return snap.docs.map((d) => {
      const data = d.data();
      return { ...data, code: data.code || d.id, id: data.id || d.id };
    });
  } catch (err) {
    if (isCloudUnavailableError(err)) firestoreBlocked = true;
    return null;
  }
}

export async function cloudAdminPatchOrderStatus(codeOrId, status, extra = {}) {
  if (firestoreBlocked) return false;
  try {
    const { db, fsMod } = await getSdk();
    const { doc, writeBatch } = fsMod;
    const code = String(codeOrId || '').trim();
    const batch = writeBatch(db);
    const patch = { status };
    if (extra && typeof extra.loyalty_stamped === 'boolean') patch.loyalty_stamped = extra.loyalty_stamped;
    batch.set(doc(db, 'orders', code), patch, { merge: true });
    batch.set(doc(db, 'order_tracking', code), { status }, { merge: true });
    await batch.commit();
    return true;
  } catch (err) {
    if (isCloudUnavailableError(err)) {
      firestoreBlocked = true;
      return false;
    }
    throw err;
  }
}

export async function cloudAdminListMessages() {
  if (firestoreBlocked) return null;
  try {
    const { db, fsMod } = await getSdk();
    const { collection, getDocs, query, orderBy } = fsMod;
    const snap = await getDocs(query(collection(db, 'messages'), orderBy('created_at', 'desc')));
    return snap.docs.map((d) => ({ ...d.data(), id: d.id }));
  } catch (err) {
    if (isCloudUnavailableError(err)) firestoreBlocked = true;
    return null;
  }
}

export async function cloudAdminPatchMessage(id, patch) {
  if (firestoreBlocked) return false;
  try {
    const { db, fsMod } = await getSdk();
    const { doc, setDoc } = fsMod;
    await setDoc(doc(db, 'messages', String(id)), { is_read: patch.is_read ? 1 : 0 }, { merge: true });
    return true;
  } catch (err) {
    if (isCloudUnavailableError(err)) {
      firestoreBlocked = true;
      return false;
    }
    throw err;
  }
}

export async function cloudAdminDeleteMessage(id) {
  if (firestoreBlocked) return false;
  try {
    const { db, fsMod } = await getSdk();
    const { doc, deleteDoc } = fsMod;
    await deleteDoc(doc(db, 'messages', String(id)));
    return true;
  } catch (err) {
    if (isCloudUnavailableError(err)) {
      firestoreBlocked = true;
      return false;
    }
    throw err;
  }
}

export async function cloudGetLoyaltyCard(phoneKey) {
  if (firestoreBlocked || !phoneKey) return null;
  try {
    const { db, fsMod } = await getSdk();
    const { doc, getDoc } = fsMod;
    const snap = await getDoc(doc(db, 'loyalty', String(phoneKey)));
    return snap.exists() ? { phone_key: snap.id, ...snap.data() } : null;
  } catch (err) {
    if (isCloudUnavailableError(err)) firestoreBlocked = true;
    return null;
  }
}

export async function cloudAdminListLoyalty() {
  if (firestoreBlocked) return null;
  try {
    const { db, fsMod } = await getSdk();
    const { collection, getDocs, query, orderBy } = fsMod;
    const snap = await getDocs(query(collection(db, 'loyalty'), orderBy('updated_at', 'desc')));
    return snap.docs.map((d) => ({ phone_key: d.id, ...d.data() }));
  } catch (err) {
    if (isCloudUnavailableError(err)) firestoreBlocked = true;
    return null;
  }
}

export async function cloudAdminSaveLoyaltyCard(phoneKey, card) {
  if (firestoreBlocked || !phoneKey) return false;
  try {
    const { db, fsMod } = await getSdk();
    const { doc, setDoc } = fsMod;
    await setDoc(doc(db, 'loyalty', String(phoneKey)), card, { merge: true });
    return true;
  } catch (err) {
    if (isCloudUnavailableError(err)) {
      firestoreBlocked = true;
      return false;
    }
    throw err;
  }
}
