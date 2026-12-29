import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth,
  signInWithEmailAndPassword,
  signOut,
  sendPasswordResetEmail,
  onAuthStateChanged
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
  firebaseConfig.projectId &&
  !String(firebaseConfig.apiKey).includes("AIzaSy...")
);

export const app = hasValidConfig ? initializeApp(firebaseConfig) : null;
export const auth = app ? getAuth(app) : null;
export const db = app ? getFirestore(app) : null;

export async function loginAdmin(email, password) {
  if (!auth) throw new Error("Firebase Auth አልተዋቀረም");
  const cred = await signInWithEmailAndPassword(auth, email, password);
  return cred.user;
}

export async function logoutAdmin() {
  if (!auth) return;
  await signOut(auth);
}

export async function resetAdminPassword(email) {
  if (!auth) throw new Error("Firebase Auth አልተዋቀረም");
  await sendPasswordResetEmail(auth, email);
}

export function watchAuth(cb) {
  if (!auth) return () => {};
  return onAuthStateChanged(auth, (user) => cb(user || null));
}

export function subscribeLive(onUpdate, onStatus) {
  if (!db) {
    onStatus?.("local", "Missing firebaseConfig");
    return () => {};
  }

  const data = { pools: [], tickets: [], settings: {}, winners: {}, alerts: [] };
  let connectedOnce = false;
  const emit = () => onUpdate({ ...data });

  const handleErr = (err) => {
    console.error("Firestore live error:", err);
    onStatus?.(connectedOnce ? "error" : "local", err?.message || "Live sync error");
  };

  const markLive = () => {
    connectedOnce = true;
    onStatus?.("live", "");
  };

  const unsubs = [
    onSnapshot(collection(db, "pools"), (s) => {
      data.pools = s.docs.map((d) => ({ id: d.id, ...d.data() }));
      markLive();
      emit();
    }, handleErr),
    onSnapshot(collection(db, "tickets"), (s) => {
      data.tickets = s.docs.map((d) => ({ id: d.id, ...d.data() }));
      markLive();
      emit();
    }, handleErr),
    onSnapshot(collection(db, "settings"), (s) => {
      const m = {};
      s.docs.forEach((d) => Object.assign(m, d.data()));
      data.settings = m;
      emit();
    }, handleErr),
    onSnapshot(collection(db, "winners"), (s) => {
      const m = {};
      s.docs.forEach((d) => {
        const v = d.data();
        m[v.poolId || d.id] = v;
      });
      data.winners = m;
      emit();
    }, handleErr),
    onSnapshot(doc(db, "meta", "alerts"), (d) => {
      data.alerts = d.exists() && Array.isArray(d.data().items) ? d.data().items : [];
      emit();
    }, handleErr)
  ];

  return () => unsubs.forEach((u) => u());
}

export async function createPoolAndTicketsLive(pool) {
  if (!db) throw new Error("Firestore አልተገናኘም");
  await setDoc(doc(db, "pools", pool.id), {
    category: pool.category,
    title: pool.title,
    price: Number(pool.price),
    total: Number(pool.total),
    p1: Number(pool.p1),
    p2: Number(pool.p2),
    p3: Number(pool.p3),
    locked: false,
    status: "open",
    createdAt: serverTimestamp()
  });

  const total = Math.min(500, Math.max(1, Number(pool.total) || 15));
  const chunkSize = 400;
  for (let start = 1; start <= total; start += chunkSize) {
    const batch = writeBatch(db);
    const end = Math.min(total, start + chunkSize - 1);
    for (let i = start; i <= end; i++) {
      const code = `T-${String(i).padStart(3, "0")}`;
      const docId = `${pool.id}_${code}`;
      batch.set(doc(db, "tickets", docId), {
        poolId: pool.id,
        ticket: code,
        seq: i,
        status: "Available",
        paymentStatus: "None"
      }, { merge: true });
    }
    await batch.commit();
  }
}

export async function claimTicketLive({ ticketId, name, phone, paymentMethod, paymentRef }) {
  if (!db) throw new Error("Firestore አልተገናኘም");
  const cleanRef = (paymentRef || "").trim() || "PENDING-VERIFY";
  await setDoc(doc(db, "ticket_payments", ticketId), {
    ticketId,
    phone,
    paymentMethod,
    paymentRef: cleanRef,
    createdAt: serverTimestamp()
  });
  await updateDoc(doc(db, "tickets", ticketId), {
    status: "Claimed",
    name,
    paymentStatus: "Pending Verification",
    claimedAt: serverTimestamp()
  });
}

export async function verifyTicketLive(ticketId) {
  if (!db) throw new Error("Firestore አልተገናኘም");
  await updateDoc(doc(db, "tickets", ticketId), {
    status: "Claimed",
    paymentStatus: "Verified",
    verifiedAt: serverTimestamp()
  });
}

export async function saveWinnerLive(poolId, tier, winnerObj) {
  if (!db) throw new Error("Firestore አልተገናኘም");
  await setDoc(
    doc(db, "winners", poolId),
    { poolId, [`tier${tier}`]: winnerObj, updatedAt: serverTimestamp() },
    { merge: true }
  );
}

export async function saveAlertsMeta(items) {
  if (!db) throw new Error("Firestore አልተገናኘም");
  await setDoc(doc(db, "meta", "alerts"), { items, updatedAt: serverTimestamp() }, { merge: true });
}
