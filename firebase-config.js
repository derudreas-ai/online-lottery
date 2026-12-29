import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  signOut
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore,
  collection,
  doc,
  setDoc,
  updateDoc,
  onSnapshot,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyDGqOkTYVCl4PDvn0nhuXaZmT9b-Pauqhc",
  authDomain: "digaf-credit-hub-c6f6c.firebaseapp.com",
  projectId: "digaf-credit-hub-c6f6c",
  storageBucket: "digaf-credit-hub-c6f6c.firebasestorage.app",
  messagingSenderId: "590084446784",
  appId: "1:590084446784:web:2139488329a9fbef27dda5"
};

export const hasValidConfig = Boolean(
  firebaseConfig.apiKey &&
  !firebaseConfig.apiKey.startsWith("YOUR_") &&
  firebaseConfig.projectId
);

const app = hasValidConfig ? initializeApp(firebaseConfig) : null;
const auth = app ? getAuth(app) : null;
const db = app ? getFirestore(app) : null;

function maskNameForPublic(fullName = "") {
  const parts = String(fullName).trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "ተሳታፊ";
  if (parts.length === 1) return parts[0].slice(0, 20);
  return `${parts[0].slice(0, 20)} ${parts[1][0]}.`;
}

function maskNumberForPublic(val = "") {
  const s = String(val).trim();
  if (s.length <= 4) return "••••";
  return `${s.slice(0, 4)}••••${s.slice(-2)}`;
}

export function watchAuth(cb) {
  if (!auth) return () => {};
  return onAuthStateChanged(auth, (user) => cb(user || null));
}

export async function loginAdmin(email, password) {
  if (!auth) throw new Error("Firebase Auth not configured");
  const cred = await signInWithEmailAndPassword(auth, email, password);
  if (!cred.user.emailVerified) {
    await signOut(auth);
    throw new Error("Please verify your admin email in Firebase Auth first.");
  }
  return cred.user;
}

export async function resetAdminPassword(email) {
  if (!auth) throw new Error("Firebase Auth not configured");
  await sendPasswordResetEmail(auth, email);
}

export async function logoutAdmin() {
  if (!auth) return;
  await signOut(auth);
}

export function subscribeLive(onData, onStatus) {
  if (!db) {
    onStatus?.("local", "Firebase not configured");
    return () => {};
  }

  const snapshotState = {
    pools: [],
    tickets: [],
    settings: {},
    alerts: [],
    winners: {}
  };

  let activeListeners = 0;
  const emit = () => onData({ ...snapshotState });

  const listen = (refOrCol, handler) => {
    activeListeners += 1;
    return onSnapshot(
      refOrCol,
      (snap) => {
        onStatus?.("live", "Firestore connected");
        handler(snap);
        emit();
      },
      (err) => {
        onStatus?.("error", err?.message || "Firestore listener error");
      }
    );
  };

  const unsubs = [
    listen(collection(db, "pools"), (snap) => {
      snapshotState.pools = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    }),
    listen(collection(db, "tickets"), (snap) => {
      snapshotState.tickets = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    }),
    listen(doc(db, "meta", "publicPay"), (snap) => {
      if (snap.exists()) {
        snapshotState.settings = { ...snapshotState.settings, ...snap.data() };
      }
    }),
    listen(doc(db, "meta", "alerts"), (snap) => {
      if (snap.exists()) {
        snapshotState.alerts = Array.isArray(snap.data()?.items) ? snap.data().items : [];
      }
    }),
    listen(collection(db, "winners"), (snap) => {
      const map = {};
      snap.docs.forEach((d) => {
        map[d.id] = d.data();
      });
      snapshotState.winners = map;
    })
  ];

  return () => {
    unsubs.forEach((u) => u?.());
    activeListeners = 0;
  };
}

export async function claimTicketLive({ poolId = "pool-10000", ticket, ticketId, name, phone, paymentMethod, paymentRef }) {
  if (!db) return;
  const id = ticketId || `${poolId}_${ticket}`;
  const cleanTicket = ticket || id.split("_").slice(1).join("_");

  await setDoc(doc(db, "tickets", id), {
    poolId,
    ticket: cleanTicket,
    status: "pending",
    maskedName: maskNameForPublic(name),
    createdAt: serverTimestamp()
  });

  if (auth?.currentUser?.emailVerified) {
    await setDoc(doc(db, "tickets", id, "private", "claim"), {
      name: String(name || "").slice(0, 80),
      phone: String(phone || "").slice(0, 25),
      paymentMethod: String(paymentMethod || "Telebirr").slice(0, 30),
      paymentRef: String(paymentRef || "").slice(0, 80),
      createdAt: serverTimestamp()
    });
  }
}

export async function verifyTicketLive(ticketId) {
  if (!db) return;
  await updateDoc(doc(db, "tickets", ticketId), {
    status: "verified",
    verifiedAt: serverTimestamp()
  });
}

export async function saveSettingsLive(settings) {
  if (!db) return;
  await setDoc(doc(db, "settings", "main"), {
    ...settings,
    updatedAt: serverTimestamp()
  }, { merge: true });

  await setDoc(doc(db, "meta", "publicPay"), {
    telebirrMask: maskNumberForPublic(settings.telebirr),
    ebirrMask: maskNumberForPublic(settings.ebirr),
    cbeMask: maskNumberForPublic(settings.cbe),
    tg: settings.tg || "",
    tt: settings.tt || "",
    yt: settings.yt || "",
    updatedAt: serverTimestamp()
  }, { merge: true });
}

export async function saveAlertsMeta(alerts) {
  if (!db) return;
  await setDoc(doc(db, "meta", "alerts"), {
    items: alerts.slice(-30),
    updatedAt: serverTimestamp()
  });
}

export async function saveWinnerLive(poolId, tier, winner) {
  if (!db) return;
  await setDoc(doc(db, "winners", poolId), {
    [`tier${tier}`]: winner,
    updatedAt: serverTimestamp()
  }, { merge: true });
}
  sendPasswordResetEmail,
  signOut
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore,
  collection,
  doc,
  setDoc,
  updateDoc,
  writeBatch,
  onSnapshot,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

export const firebaseConfig = {
  apiKey: "AIzaSyDGqOkTYVCl4PDvn0nhuXaZmT9b-Pauqhc",
  authDomain: "digaf-credit-hub-c6f6c.firebaseapp.com",
  projectId: "digaf-credit-hub-c6f6c",
  storageBucket: "digaf-credit-hub-c6f6c.firebasestorage.app",
  messagingSenderId: "590084446784",
  appId: "1:590084446784:web:2139488329a9fbef27dda5"
};

export const hasValidConfig =
  Boolean(firebaseConfig.apiKey) && !firebaseConfig.apiKey.startsWith("REPLACE_");

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

export function watchAuth(cb) {
  return onAuthStateChanged(auth, cb);
}

export async function loginAdmin(email, password) {
  const cred = await signInWithEmailAndPassword(auth, email, password);
  return cred.user;
}

export async function resetAdminPassword(email) {
  await sendPasswordResetEmail(auth, email);
}

export async function logoutAdmin() {
  await signOut(auth);
}

export async function createPoolAndTicketsLive(pool) {
  await setDoc(
    doc(db, "pools", pool.id),
    {
      ...pool,
      status: "open",
      updatedAt: serverTimestamp()
    },
    { merge: true }
  );

  const batch = writeBatch(db);
  const total = Math.min(500, Math.max(1, Number(pool.total) || 15));
  for (let i = 1; i <= total; i++) {
    const code = `T-${String(i).padStart(3, "0")}`;
    const ticketId = `${pool.id}_${code}`;
    batch.set(
      doc(db, "tickets", ticketId),
      {
        poolId: pool.id,
        ticket: code,
        status: "Available",
        paymentStatus: "Available",
        updatedAt: serverTimestamp()
      },
      { merge: true }
    );
  }
  await batch.commit();
}

export async function claimTicketLive({ ticketId, name, phone, paymentMethod, paymentRef }) {
  await setDoc(
    doc(db, "tickets", ticketId),
    {
      name,
      phone,
      paymentMethod,
      paymentRef: paymentRef || "",
      status: "Pending",
      paymentStatus: "Pending Verification",
      claimedAt: serverTimestamp()
    },
    { merge: true }
  );
}

export async function verifyTicketLive(ticketId) {
  await updateDoc(doc(db, "tickets", ticketId), {
    status: "Verified",
    paymentStatus: "Verified",
    verifiedAt: serverTimestamp()
  });
}

export async function saveWinnerLive(poolId, tier, winner) {
  const tierKey = `tier${Number(tier)}`;
  await setDoc(
    doc(db, "winners", poolId),
    {
      [tierKey]: {
        ticket: winner.ticket,
        name: winner.name || "ተሳታፊ",
        auditHash: winner.auditHash || "",
        eligibleCount: winner.eligibleCount ?? 0,
        drawnAt: winner.drawnAt || Date.now()
      },
      updatedAt: serverTimestamp()
    },
    { merge: true }
  );
}

export async function saveSettingsLive(settings) {
  await setDoc(
    doc(db, "settings", "public"),
    { ...settings, updatedAt: serverTimestamp() },
    { merge: true }
  );
}

export async function saveAlertsMeta(alerts) {
  await setDoc(
    doc(db, "meta", "alerts"),
    { items: alerts, updatedAt: serverTimestamp() },
    { merge: true }
  );
}

export function subscribeLive(onData, onStatus) {
  const snapshot = {
    pools: [],
    tickets: [],
    settings: {},
    winners: {},
    alerts: []
  };

  const emit = () => onData({ ...snapshot });

  const unsubs = [
    onSnapshot(
      collection(db, "pools"),
      (snap) => {
        snapshot.pools = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        onStatus?.("live", "Connected");
        emit();
      },
      (err) => onStatus?.("error", err?.message || "pools error")
    ),
    onSnapshot(
      collection(db, "tickets"),
      (snap) => {
        snapshot.tickets = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        emit();
      },
      (err) => onStatus?.("error", err?.message || "tickets error")
    ),
    onSnapshot(
      doc(db, "settings", "public"),
      (snap) => {
        if (snap.exists()) snapshot.settings = snap.data();
        emit();
      },
      () => {}
    ),
    onSnapshot(
      collection(db, "winners"),
      (snap) => {
        const map = {};
        snap.docs.forEach((d) => {
          map[d.id] = d.data();
        });
        snapshot.winners = map;
        emit();
      },
      () => {}
    ),
    onSnapshot(
      doc(db, "meta", "alerts"),
      (snap) => {
        if (snap.exists() && Array.isArray(snap.data()?.items)) {
          snapshot.alerts = snap.data().items;
          emit();
        }
      },
      () => {}
    )
  ];

  return () => unsubs.forEach((u) => u());
}
