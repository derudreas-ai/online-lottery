import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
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
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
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

  let sawLive = false;
  const emit = () => onData({ ...snapshotState });

  const listen = (refOrCol, handler) =>
    onSnapshot(
      refOrCol,
      (snap) => {
        sawLive = true;
        onStatus?.("live", "Firestore connected");
        handler(snap);
        emit();
      },
      (err) => {
        onStatus?.(sawLive ? "live" : "error", err?.message || "Firestore listener error");
      }
    );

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
  };
}

export async function savePoolLive(pool) {
  if (!db || !pool?.id) return;
  await setDoc(doc(db, "pools", pool.id), {
    ...pool,
    updatedAt: serverTimestamp()
  }, { merge: true });
}

export async function deletePoolLive(poolId) {
  if (!db || !poolId) return;
  await deleteDoc(doc(db, "pools", poolId));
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

export async function loadPrivateTicketPhones(ticketIds = []) {
  if (!db || !auth?.currentUser?.emailVerified) return [];
  const rows = [];

  if (Array.isArray(ticketIds) && ticketIds.length) {
    for (const id of ticketIds) {
      const snap = await getDocs(collection(db, "tickets", id, "private")).catch(() => null);
      if (!snap) continue;
      snap.forEach((d) => {
        const data = d.data() || {};
        if (data.phone || data.mobile || data.phoneNumber) {
          rows.push({ ticketId: id, ...data });
        }
      });
    }
    return rows;
  }

  const ticketsSnap = await getDocs(collection(db, "tickets")).catch(() => null);
  if (!ticketsSnap) return [];
  for (const tDoc of ticketsSnap.docs) {
    const id = tDoc.id;
    const privSnap = await getDocs(collection(db, "tickets", id, "private")).catch(() => null);
    if (!privSnap) continue;
    privSnap.forEach((d) => {
      const data = d.data() || {};
      if (data.phone || data.mobile || data.phoneNumber) {
        rows.push({ ticketId: id, ...data });
      }
    });
  }
  return rows;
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
