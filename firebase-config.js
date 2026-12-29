import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth,
  signInWithEmailAndPassword,
  signOut,
  sendPasswordResetEmail
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {const firebaseConfig = {
  apiKey: "AIzaSyDGqOkTYVCl4PDvn0nhuXaZmT9b-Pauqhc",
  authDomain: "digaf-credit-hub-c6f6c.firebaseapp.com",
  projectId: "digaf-credit-hub-c6f6c",
  storageBucket: "digaf-credit-hub-c6f6c.firebasestorage.app",
  messagingSenderId: "590084446784",
  appId: "1:590084446784:web:2139488329a9fbef27dda5"
};
  getFirestore,
  collection,
  doc,
  setDoc,
  updateDoc,
  onSnapshot,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// የራስህን Firebase config እዚህ አስቀምጥ
const firebaseConfig = {};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

export async function loginAdmin(email, password) {
  const cred = await signInWithEmailAndPassword(auth, email, password);
  return cred.user;
}

export async function logoutAdmin() {
  await signOut(auth);
}

export async function resetAdminPassword(email) {
  await sendPasswordResetEmail(auth, email);
}

export function subscribeLive(onUpdate) {
  const data = { pools: [], tickets: [], settings: {}, winners: {}, alerts: [] };
  const emit = () => onUpdate({ ...data });

  const unsubs = [
    onSnapshot(collection(db, "pools"), (s) => {
      data.pools = s.docs.map((d) => ({ id: d.id, ...d.data() }));
      emit();
    }, () => {}),
    onSnapshot(collection(db, "tickets"), (s) => {
      data.tickets = s.docs.map((d) => ({ id: d.id, ...d.data() }));
      emit();
    }, () => {}),
    onSnapshot(collection(db, "settings"), (s) => {
      const m = {};
      s.docs.forEach((d) => Object.assign(m, d.data()));
      data.settings = m;
      emit();
    }, () => {}),
    onSnapshot(collection(db, "winners"), (s) => {
      const m = {};
      s.docs.forEach((d) => {
        const v = d.data();
        m[v.poolId || d.id] = v;
      });
      data.winners = m;
      emit();
    }, () => {}),
    onSnapshot(doc(db, "meta", "alerts"), (d) => {
      data.alerts = d.exists() && Array.isArray(d.data().items) ? d.data().items : [];
      emit();
    }, () => {})
  ];

  return () => unsubs.forEach((u) => u());
}

export async function claimTicketLive({ ticketId, name, phone, paymentMethod, paymentRef }) {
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
  await updateDoc(doc(db, "tickets", ticketId), {
    status: "Claimed",
    paymentStatus: "Verified",
    verifiedAt: serverTimestamp()
  });
}

export async function saveAlertsMeta(items) {
  await setDoc(doc(db, "meta", "alerts"), { items, updatedAt: serverTimestamp() }, { merge: true });
}
