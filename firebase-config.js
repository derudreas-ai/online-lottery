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
  setDoc,
  updateDoc,
  writeBatch,
  onSnapshot,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

export const firebaseConfig = {const firebaseConfig = {
  apiKey: "AIzaSyDGqOkTYVCl4PDvn0nhuXaZmT9b-Pauqhc",
  authDomain: "digaf-credit-hub-c6f6c.firebaseapp.com",
  projectId: "digaf-credit-hub-c6f6c",
  storageBucket: "digaf-credit-hub-c6f6c.firebasestorage.app",
  messagingSenderId: "590084446784",
  appId: "1:590084446784:web:2139488329a9fbef27dda5"
};
  apiKey: "REPLACE_WITH_YOUR_API_KEY",
  authDomain: "digaf-credit-hub-c6f6c.firebaseapp.com",
  projectId: "digaf-credit-hub-c6f6c",
  storageBucket: "digaf-credit-hub-c6f6c.appspot.com",
  messagingSenderId: "REPLACE_WITH_SENDER_ID",
  appId: "REPLACE_WITH_APP_ID"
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
