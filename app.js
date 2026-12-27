import { USE_FIREBASE, ADMIN_EMAIL, firebaseConfig } from "./firebase-config.js";

const $ = (id) => document.getElementById(id);
const STORAGE_KEY = "ds_draw_state_v3";

const DEFAULT_STATE = {
  payment: { phone: "0911000000", telebirr: "0911000000", ebirr: "0911000000", cbe: "1000000000000" },
  liveLinks: { telegram: "", tiktok: "", youtube: "" },
  draws: [
    { id: "d-1000", title: "1,000 ብር ልዩ ዕጣ", price: 1000, totalTickets: 30, prize1: 15000, prize2: 5000, prize3: 2000, countdownEndsAt: null, alerted5: false, alerted2: false, alerted1: false },
    { id: "d-500", title: "500 ብር ፈጣን ዕጣ", price: 500, totalTickets: 40, prize1: 10000, prize2: 3000, prize3: 1000, countdownEndsAt: null, alerted5: false, alerted2: false, alerted1: false }
  ],
  activeDrawId: "d-1000",
  bookings: [],
  alerts: [{ type: "info", msg: "ወደ DS Draw እንኳን በደህና መጡ። ዕጣ ይምረጡ፣ ቲኬት ይቁረጡና ክፍያ ያረጋግጡ።", time: nowTime() }],
  news: [{ title: "የመክፈቻ ማስታወቂያ", body: "ሁሉም ቲኬቶች ሲያልቁ ሲስተሙ በራሱ 5 ደቂቃ ቆጠራ ይጀምራል።", audioUrl: null, time: nowTime() }],
  winners: []
};

let state = loadState();
let selectedTicket = null;
let mediaRecorder = null;
let chunks = [];
let recordedBlob = null;
let recordedUrl = null;
let db = null;
let storage = null;
let auth = null;
let authModule = null;
let isAdminAuthenticated = false;
let currentAdminEmail = "";
let isWritingCloud = false;

function nowTime() {
  return new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return { ...structuredClone(DEFAULT_STATE), ...JSON.parse(raw) };
  } catch (_) {}
  return structuredClone(DEFAULT_STATE);
}

function saveState() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (_) {}
}

function requireAdmin() {
  if (!isAdminAuthenticated) {
    openAdminModal();
    return false;
  }
  return true;
}

function isDrawLocked(drawId) {
  return state.bookings.some((b) => b.drawId === drawId && b.status === "verified");
}

function setDrawFormLocked(locked) {
  ["drawTitle", "drawPrice", "drawTotal", "drawP1", "drawP2", "drawP3", "btnSaveDraw"].forEach((id) => {
    const el = $(id);
    if (el) el.disabled = locked;
  });
  $("drawLockNotice").textContent = locked
    ? "🔒 ይህ ዕጣ የተረጋገጠ (verified) ክፍያ ስላለው ዋጋ፣ ብዛት፣ ርዕስ ወይም ሽልማት መቀየር አይቻልም።"
    : "✏️ ይህ ዕጣ ገና የተረጋገጠ ክፍያ የለውም — ማስተካከል ይቻላል።";
}

async function initFirebase() {
  if (!USE_FIREBASE) {
    $("modePill").textContent = "● Demo Mode";
    updateAdminVisibility();
    return;
  }

  const { initializeApp } = await import("https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js");
  const fs = await import("https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js");
  const st = await import("https://www.gstatic.com/firebasejs/10.12.2/firebase-storage.js");
  authModule = await import("https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js");

  const app = initializeApp(firebaseConfig);
  db = { ...fs, instance: fs.getFirestore(app) };
  storage = { ...st, instance: st.getStorage(app) };
  auth = authModule.getAuth(app);
  $("modePill").textContent = "● Firebase Live";

  authModule.onAuthStateChanged(auth, (user) => {
    const expected = (ADMIN_EMAIL || "").trim().toLowerCase();
    const actual = (user?.email || "").trim().toLowerCase();
    isAdminAuthenticated = Boolean(user && (!expected || actual === expected));
    currentAdminEmail = user?.email || "";
    updateAdminVisibility();
  });

  db.onSnapshot(db.doc(db.instance, "ds_draw", "main"), (snap) => {
    if (!snap.exists() || isWritingCloud) return;
    const remote = snap.data();
    state = { ...structuredClone(DEFAULT_STATE), ...remote };
    saveState();
    renderAll();
  }, (err) => {
    console.error("Firestore read error:", err);
  });
}

function updateAdminVisibility() {
  const tabBtn = $("adminTabBtn");
  const openBtn = $("btnOpenAdminLogin");
  const logoutBtn = $("btnAdminLogout");
  const badge = $("adminSessionLabel");

  if (isAdminAuthenticated) {
    tabBtn.style.display = "inline-block";
    openBtn.style.display = "none";
    logoutBtn.style.display = "inline-block";
    badge.textContent = `Admin: ${currentAdminEmail}`;
  } else {
    tabBtn.style.display = "none";
    openBtn.style.display = "inline-block";
    logoutBtn.style.display = "none";
    badge.textContent = "";
    if ($("adminPane").classList.contains("active")) switchPane("playPane");
  }
}

function openAdminModal() {
  $("adminLoginError").textContent = "";
  $("adminEmailInput").value = (ADMIN_EMAIL || "").trim();
  $("adminPasswordInput").value = "";
  $("adminModal").classList.add("open");
  $("adminPasswordInput").focus();
}

function closeAdminModal() {
  $("adminModal").classList.remove("open");
}

$("btnOpenAdminLogin").addEventListener("click", openAdminModal);
$("btnCloseModal").addEventListener("click", closeAdminModal);
$("adminModal").addEventListener("click", (e) => {
  if (e.target === $("adminModal")) closeAdminModal();
});
window.addEventListener("hashchange", () => {
  if (location.hash === "#admin" && !isAdminAuthenticated) openAdminModal();
});

$("adminLoginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = $("adminEmailInput").value.trim();
  const password = $("adminPasswordInput").value;
  $("adminLoginError").textContent = "";

  if (!USE_FIREBASE) {
    $("adminLoginError").textContent = "በFirebase Live ሁነታ ብቻ የአድሚን መግቢያ ይፈቀዳል። firebase-config.js ውስጥ USE_FIREBASE = true ያድርጉ።";
    return;
  }

  try {
    const cred = await authModule.signInWithEmailAndPassword(auth, email, password);
    const expected = (ADMIN_EMAIL || "").trim().toLowerCase();
    if (expected && (cred.user.email || "").toLowerCase() !== expected) {
      await authModule.signOut(auth);
      $("adminLoginError").textContent = "ይህ ጂሜይል የአስተዳዳሪ ፈቃድ የለውም።";
      return;
    }
    isAdminAuthenticated = true;
    currentAdminEmail = cred.user.email || email;
    updateAdminVisibility();
    closeAdminModal();
    switchPane("adminPane");
    notify("የአስተዳዳሪ መግቢያ ተሳክቷል ✅");
  } catch (err) {
    $("adminLoginError").textContent = `መግቢያ አልተሳካም (${err.code || "auth-error"})።`;
  }
});

$("btnAdminLogout").addEventListener("click", async () => {
  if (USE_FIREBASE && auth && authModule) await authModule.signOut(auth);
  isAdminAuthenticated = false;
  currentAdminEmail = "";
  updateAdminVisibility();
  switchPane("playPane");
  notify("ከአስተዳዳሪ ወጥተዋል።");
});

function switchPane(paneId) {
  document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b.dataset.pane === paneId));
  document.querySelectorAll(".pane").forEach((p) => p.classList.toggle("active", p.id === paneId));
}

async function syncCloud() {
  saveState();
  if (!USE_FIREBASE || !db || !isAdminAuthenticated) return;
  isWritingCloud = true;
  try {
    await db.setDoc(db.doc(db.instance, "ds_draw", "main"), state, { merge: true });
  } catch (err) {
    console.error("Firestore write error:", err);
    notify(`Cloud ማስቀመጥ አልተሳካም: ${err.code || err.message}`, "danger");
  } finally {
    isWritingCloud = false;
  }
}

function notify(msg, type = "info") {
  state.alerts.unshift({ type, msg, time: nowTime() });
  if (state.alerts.length > 40) state.alerts.pop();
  saveState();
  renderAlerts();

  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = msg;
  $("toasts").appendChild(el);
  setTimeout(() => el.remove(), 5000);

  if ("Notification" in window && Notification.permission === "granted") {
    new Notification("DS Draw", { body: msg });
  }
}

function getActiveDraw() {
  return state.draws.find((d) => d.id === state.activeDrawId) || state.draws[0];
}

function drawBookings(drawId) {
  return state.bookings.filter((b) => b.drawId === drawId);
}

$("btnNotif").addEventListener("click", async () => {
  if (!("Notification" in window)) return alert("ብራውዘሩ ማሳወቂያን አይደግፍም።");
  const p = await Notification.requestPermission();
  if (p === "granted") notify("ማሳወቂያ በርቷል ✅");
});

document.querySelectorAll(".tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    if (btn.dataset.pane === "adminPane" && !isAdminAuthenticated) return openAdminModal();
    switchPane(btn.dataset.pane);
  });
});

document.querySelectorAll("[data-copy]").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const val = $(btn.dataset.copy).textContent.trim();
    try { await navigator.clipboard.writeText(val); } catch (_) {}
    notify(`ተቀድቷል: ${val}`);
  });
});

$("btnBook").addEventListener("click", () => {
  const draw = getActiveDraw();
  if (!draw) return;
  const name = $("pName").value.trim();
  const phone = $("pPhone").value.trim();
  if (!name || !phone) return alert("እባክዎ ስም እና ስልክ ቁጥር ያስገቡ።");
  if (!selectedTicket) return alert("እባክዎ ከቲኬቶች አንዱን ይምረጡ።");

  const exists = state.bookings.some((b) => b.drawId === draw.id && b.ticket === selectedTicket && b.status !== "rejected");
  if (exists) return alert("ይህ ቲኬት ተይዟል። ሌላ ይምረጡ።");

  const booking = {
    id: "bk-" + Date.now(),
    drawId: draw.id,
    drawTitle: draw.title,
    ticket: selectedTicket,
    name,
    phone,
    amount: draw.price,
    proof: "",
    status: "pending",
    createdAt: nowTime()
  };
  state.bookings.unshift(booking);
  selectedTicket = null;
  $("pName").value = "";
  $("pPhone").value = "";
  saveState();
  renderAll();
  notify(`🎟️ ${booking.ticket} ተይዟል (${name})። እባክዎ ክፍያ ፈጽመው Verify ያድርጉ።`, "warn");

  const takenCount = drawBookings(draw.id).filter((b) => b.status !== "rejected").length;
  if (takenCount >= draw.totalTickets && !draw.countdownEndsAt) {
    draw.countdownEndsAt = Date.now() + 5 * 60 * 1000;
    draw.alerted5 = false; draw.alerted2 = false; draw.alerted1 = false;
    saveState();
    notify(`🔥 ${draw.title} ቲኬቶች ሞልተዋል! 5 ደቂቃ ቆጠራ ተጀምሯል።`, "danger");
  }
});

$("btnSubmitProof").addEventListener("click", () => {
  const ticket = $("vTicket").value.trim();
  const proof = $("vProof").value.trim();
  if (!ticket || !proof) return alert("ቲኬት ቁጥር እና የደረሰኝ ሊንክ/ቁጥር ያስገቡ።");
  const draw = getActiveDraw();
  const bk = state.bookings.find((b) => b.drawId === draw.id && b.ticket === ticket && b.status !== "rejected");
  if (!bk) return alert("በዚህ ዕጣ ውስጥ እንደዚህ ያለ ወረፋ አልተገኘም።");
  bk.proof = proof;
  saveState();
  renderBookings();
  $("vTicket").value = "";
  $("vProof").value = "";
  notify(`📩 የ${ticket} ደረሰኝ ገብቷል። አድሚን ያረጋግጠዋል።`);
});

$("btnSaveSettings").addEventListener("click", async () => {
  if (!requireAdmin()) return;
  state.payment = {
    phone: $("cfgPhone").value.trim(),
    telebirr: $("cfgTelebirr").value.trim(),
    ebirr: $("cfgEbirr").value.trim(),
    cbe: $("cfgCbe").value.trim()
  };
  state.liveLinks = {
    telegram: $("cfgTg").value.trim(),
    tiktok: $("cfgTt").value.trim(),
    youtube: $("cfgYt").value.trim()
  };
  await syncCloud();
  renderAll();
  notify("የክፍያ እና የቀጥታ ሊንኮች ተቀምጠዋል ✅");
});

$("btnClearDrawForm").addEventListener("click", () => {
  if (!requireAdmin()) return;
  $("drawEditId").value = "";
  $("drawTitle").value = "";
  $("drawPrice").value = "";
  $("drawTotal").value = "";
  $("drawP1").value = "";
  $("drawP2").value = "";
  $("drawP3").value = "";
  setDrawFormLocked(false);
});

$("btnSaveDraw").addEventListener("click", async () => {
  if (!requireAdmin()) return;
  const editId = $("drawEditId").value.trim();
  if (editId && isDrawLocked(editId)) {
    alert("🔒 ይህ ዕጣ የተረጋገጠ (verified) ክፍያ ስላለው መቀየር አይቻልም።");
    return;
  }
  const id = editId || "d-" + Date.now();
  const item = {
    id,
    title: $("drawTitle").value.trim() || "አዲስ ዕጣ",
    price: Math.max(1, Number($("drawPrice").value) || 500),
    totalTickets: Math.max(5, Math.min(200, Number($("drawTotal").value) || 30)),
    prize1: Math.max(0, Number($("drawP1").value) || 10000),
    prize2: Math.max(0, Number($("drawP2").value) || 3000),
    prize3: Math.max(0, Number($("drawP3").value) || 1000),
    countdownEndsAt: null,
    alerted5: false, alerted2: false, alerted1: false
  };
  const idx = state.draws.findIndex((d) => d.id === id);
  if (idx >= 0) state.draws[idx] = { ...state.draws[idx], ...item };
  else state.draws.unshift(item);
  state.activeDrawId = id;
  $("drawEditId").value = "";
  await syncCloud();
  renderAll();
  notify(`ዕጣ ተቀምጧል: ${item.title}`);
});

$("btnStart5Min").addEventListener("click", async () => {
  if (!requireAdmin()) return;
  const draw = getActiveDraw();
  draw.countdownEndsAt = Date.now() + 5 * 60 * 1000;
  draw.alerted5 = false; draw.alerted2 = false; draw.alerted1 = false;
  await syncCloud();
  notify(`⏱️ ${draw.title} — 5 ደቂቃ ቆጠራ ተጀምሯል!`, "warn");
});

window.setBookingStatus = async (id, status) => {
  if (!requireAdmin()) return;
  const bk = state.bookings.find((b) => b.id === id);
  if (!bk) return;
  if (bk.status === "verified" && status === "rejected") {
    const ok = confirm(`⚠️ ቲኬት ${bk.ticket} ቀድሞ Verified ሆኗል። እርግጠኛ ነዎት መሰረዝ ይፈልጋሉ?`);
    if (!ok) return;
  }
  bk.status = status;
  await syncCloud();
  renderAll();
  notify(`ቲኬት ${bk.ticket} — ${status === "verified" ? "ተረጋግጧል ✅" : "ተሰርዟል ❌"}`);
};

$("btnPublishWinners").addEventListener("click", async () => {
  if (!requireAdmin()) return;
  const draw = getActiveDraw();
  const w1 = $("win1").value.trim();
  const w2 = $("win2").value.trim();
  const w3 = $("win3").value.trim();
  if (!w1 && !w2 && !w3) return alert("ቢያንስ የአንድ ዕጣ ቲኬት ያስገቡ።");
  state.winners.unshift({
    drawTitle: draw.title,
    w1, p1: draw.prize1,
    w2, p2: draw.prize2,
    w3, p3: draw.prize3,
    time: new Date().toLocaleString()
  });
  await syncCloud();
  renderWinners();
  notify(`🏆 ${draw.title} አሸናፊዎች ይፋ ሆኑ!`, "warn");
});

$("btnRec").addEventListener("click", async () => {
  if (!requireAdmin()) return;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    chunks = [];
    mediaRecorder = new MediaRecorder(stream);
    mediaRecorder.ondataavailable = (e) => chunks.push(e.data);
    mediaRecorder.onstop = () => {
      recordedBlob = new Blob(chunks, { type: "audio/webm" });
      recordedUrl = URL.createObjectURL(recordedBlob);
      $("recAudio").src = recordedUrl;
      $("recAudio").style.display = "block";
      $("recLabel").textContent = "ተቀርጿል ✅";
      stream.getTracks().forEach((t) => t.stop());
    };
    mediaRecorder.start();
    $("btnRec").disabled = true; $("btnStop").disabled = false;
    $("recLabel").textContent = "እየቀረጸ ነው...";
  } catch (_) {
    alert("ማይክሮፎን አልተገኘም።");
  }
});

$("btnStop").addEventListener("click", () => {
  if (mediaRecorder && mediaRecorder.state !== "inactive") mediaRecorder.stop();
  $("btnRec").disabled = false; $("btnStop").disabled = true;
});

$("btnSendNews").addEventListener("click", async () => {
  if (!requireAdmin()) return;
  const title = $("newsTitle").value.trim() || "ማሳወቂያ";
  const body = $("newsBody").value.trim();
  let audioUrl = recordedUrl;
  if (USE_FIREBASE && storage && recordedBlob) {
    const ref = storage.ref(storage.instance, `voice/${Date.now()}.webm`);
    await storage.uploadBytes(ref, recordedBlob);
    audioUrl = await storage.getDownloadURL(ref);
  }
  state.news.unshift({ title, body, audioUrl, time: nowTime() });
  $("newsTitle").value = ""; $("newsBody").value = "";
  recordedBlob = null; recordedUrl = null; $("recAudio").style.display = "none"; $("recLabel").textContent = "ዝግጁ";
  await syncCloud();
  renderNews();
  notify(`📢 አዲስ ዜና: ${title}`);
});

setInterval(() => {
  const draw = getActiveDraw();
  const badge = $("countdownBadge");
  if (!draw || !draw.countdownEndsAt) {
    badge.textContent = "ቆጠራ: ዝግጁ";
    badge.className = "countdown";
    return;
  }
  const remMs = draw.countdownEndsAt - Date.now();
  if (remMs <= 0) {
    badge.textContent = "00:00 — ዕጣ ወጣ!";
    badge.className = "countdown danger";
    return;
  }
  const sec = Math.floor(remMs / 1000);
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  badge.textContent = `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  badge.className = m < 1 ? "countdown danger" : m < 5 ? "countdown warn" : "countdown";

  if (sec <= 300 && sec > 295 && !draw.alerted5) { draw.alerted5 = true; saveState(); notify("⏰ ዕጣው ሊወጣ 5 ደቂቃ ቀረው!", "warn"); }
  if (sec <= 120 && sec > 115 && !draw.alerted2) { draw.alerted2 = true; saveState(); notify("⚡ 2 ደቂቃ ቀረው — ላይቭ ይግቡ!", "warn"); }
  if (sec <= 60 && sec > 55 && !draw.alerted1) { draw.alerted1 = true; saveState(); notify("🚨 1 ደቂቃ ብቻ ቀረው!", "danger"); }
}, 1000);

function renderLiveLinks() {
  const setLink = (id, url) => {
    const a = $(id);
    const clean = (url || "").trim();
    if (clean) { a.href = clean; a.classList.remove("disabled"); }
    else { a.href = "#"; a.classList.add("disabled"); }
  };
  setLink("linkTg", state.liveLinks.telegram);
  setLink("linkTt", state.liveLinks.tiktok);
  setLink("linkYt", state.liveLinks.youtube);
}

function renderDraws() {
  const box = $("drawChips");
  box.innerHTML = "";
  state.draws.forEach((d) => {
    const b = document.createElement("button");
    b.className = "draw-chip" + (d.id === state.activeDrawId ? " active" : "");
    b.textContent = `${d.title} (${d.price} ብር)`;
    b.addEventListener("click", () => { state.activeDrawId = d.id; selectedTicket = null; renderAll(); });
    box.appendChild(b);
  });

  const draw = getActiveDraw();
  const bks = drawBookings(draw.id);
  const verified = bks.filter((b) => b.status === "verified").length;
  const pending = bks.filter((b) => b.status === "pending").length;

  $("drawTitleView").textContent = draw.title;
  $("stPrice").textContent = `${draw.price.toLocaleString()} ብር`;
  $("stTotal").textContent = draw.totalTickets;
  $("stPending").textContent = pending;
  $("stVerified").textContent = verified;
  $("prizeSummary").textContent = `1ኛ: ${draw.prize1.toLocaleString()} · 2ኛ: ${draw.prize2.toLocaleString()} · 3ኛ: ${draw.prize3.toLocaleString()} ብር`;

  const grid = $("ticketGrid");
  grid.innerHTML = "";
  for (let i = 1; i <= draw.totalTickets; i++) {
    const code = "T-" + String(i).padStart(3, "0");
    const bk = bks.find((x) => x.ticket === code && x.status !== "rejected");
    const btn = document.createElement("button");
    btn.textContent = code;
    btn.className = "t-btn";
    if (bk) {
      btn.classList.add(bk.status);
      btn.disabled = true;
    } else {
      if (selectedTicket === code) btn.classList.add("selected");
      btn.addEventListener("click", () => { selectedTicket = code; renderDraws(); });
    }
    grid.appendChild(btn);
  }

  $("adminDrawList").innerHTML = state.draws.map((d) => {
    const locked = isDrawLocked(d.id);
    return `
      <div class="pay-row">
        <div>
          <strong>${d.title}</strong>
          <span class="muted">(${d.price} ብር · ${d.totalTickets} ቲኬት)</span>
          ${locked ? '<span class="badge b-verified">🔒 Locked</span>' : ""}
        </div>
        <button class="btn btn-ghost btn-sm" onclick="editDraw('${d.id}')">${locked ? "View" : "Edit"}</button>
      </div>
    `;
  }).join("");

  const currentEditId = $("drawEditId").value;
  setDrawFormLocked(currentEditId ? isDrawLocked(currentEditId) : false);
}

window.editDraw = (id) => {
  if (!requireAdmin()) return;
  const d = state.draws.find((x) => x.id === id);
  if (!d) return;
  const locked = isDrawLocked(d.id);
  $("drawEditId").value = d.id;
  $("drawTitle").value = d.title;
  $("drawPrice").value = d.price;
  $("drawTotal").value = d.totalTickets;
  $("drawP1").value = d.prize1;
  $("drawP2").value = d.prize2;
  $("drawP3").value = d.prize3;
  setDrawFormLocked(locked);
  notify(locked ? `${d.title} የተረጋገጠ ክፍያ ስላለው ተቆልፏል 🔒` : `Editing ${d.title}`);
};

function renderPayment() {
  $("payPhone").textContent = state.payment.phone || "-";
  $("payTelebirr").textContent = state.payment.telebirr || "-";
  $("payEbirr").textContent = state.payment.ebirr || "-";
  $("payCbe").textContent = state.payment.cbe || "-";

  $("cfgPhone").value = state.payment.phone || "";
  $("cfgTelebirr").value = state.payment.telebirr || "";
  $("cfgEbirr").value = state.payment.ebirr || "";
  $("cfgCbe").value = state.payment.cbe || "";
  $("cfgTg").value = state.liveLinks.telegram || "";
  $("cfgTt").value = state.liveLinks.tiktok || "";
  $("cfgYt").value = state.liveLinks.youtube || "";
}

function renderBookings() {
  $("queueBody").innerHTML = state.bookings.map((b) => `
    <tr>
      <td><strong>${b.ticket}</strong></td>
      <td>${b.drawTitle}</td>
      <td>${b.name}</td>
      <td>${b.proof ? "ገብቷል" : "<span class='muted'>በመጠባበቅ ላይ</span>"}</td>
      <td><span class="badge b-${b.status}">${b.status}</span></td>
    </tr>
  `).join("");

  $("adminVerifyBody").innerHTML = state.bookings.map((b) => `
    <tr>
      <td><strong>${b.ticket}</strong></td>
      <td>${b.drawTitle}</td>
      <td>${b.name}<br><span class="muted">${b.phone}</span></td>
      <td>${b.proof || "-"}</td>
      <td><span class="badge b-${b.status}">${b.status}</span></td>
      <td>
        <button class="btn btn-teal btn-sm" onclick="setBookingStatus('${b.id}','verified')">Verify</button>
        <button class="btn btn-danger btn-sm" onclick="setBookingStatus('${b.id}','rejected')">Reject</button>
      </td>
    </tr>
  `).join("");
}

function renderAlerts() {
  $("alertsList").innerHTML = state.alerts.map((a) => `
    <li class="${a.type}"><div>${a.msg}</div><small>${a.time}</small></li>
  `).join("");
}

function renderNews() {
  $("newsList").innerHTML = state.news.map((n) => `
    <article class="news-item">
      <div class="card-head"><strong>${n.title}</strong><span class="muted">${n.time}</span></div>
      ${n.body ? `<p>${n.body}</p>` : ""}
      ${n.audioUrl ? `<audio controls src="${n.audioUrl}"></audio>` : ""}
    </article>
  `).join("");
}

function renderWinners() {
  $("winnersList").innerHTML = state.winners.length ? state.winners.map((w) => `
    <article class="winner-item">
      <div class="card-head"><strong>${w.drawTitle}</strong><span class="muted">${w.time}</span></div>
      <div>🥇 1ኛ: <b>${w.w1 || "-"}</b> (${Number(w.p1).toLocaleString()} ብር) · 🥈 2ኛ: <b>${w.w2 || "-"}</b> (${Number(w.p2).toLocaleString()} ብር) · 🥉 3ኛ: <b>${w.w3 || "-"}</b> (${Number(w.p3).toLocaleString()} ብር)</div>
    </article>
  `).join("") : `<p class="muted">ገና የተመዘገበ ውጤት የለም።</p>`;
}

function renderAll() {
  renderLiveLinks();
  renderDraws();
  renderPayment();
  renderBookings();
  renderAlerts();
  renderNews();
  renderWinners();
  updateAdminVisibility();
}

renderAll();
initFirebase();
if (location.hash === "#admin" && !isAdminAuthenticated) openAdminModal();
