import { USE_FIREBASE, ADMIN_EMAIL, firebaseConfig } from "./firebase-config.js";

const $ = (id) => document.getElementById(id);
const HOLD_MS = 5 * 60 * 1000;

let db = null;
let auth = null;
let authModule = null;
let fs = null;
let isAdmin = false;
let currentEmail = "";
let selectedTicketIds = [];
let activePoolId = null;
let unsubPayments = null;
let soundEnabled = true;
let lastCelebratedId = null;
let lastAlertId = null;
let spinTimer = null;

let pools = [];
let tickets = [];
let payments = [];
let winners = [];
let alerts = [];
let liveDrawState = null;
let settings = {
  payment: { telebirr: "0911000000", ebirr: "0911000000", cbe: "1000000000000" },
  liveLinks: { telegram: "", tiktok: "", youtube: "" }
};

function toast(msg, type = "info") {
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = msg;
  $("toasts").appendChild(el);
  setTimeout(() => el.remove(), 4500);
  if ("Notification" in window && Notification.permission === "granted") {
    new Notification("DS Draw", { body: msg });
  }
}

function playAlarmTone() {
  if (!soundEnabled) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    [880, 1174.66, 880, 1318.5].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.001, ctx.currentTime + i * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.14, ctx.currentTime + i * 0.14 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.14 + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + i * 0.14);
      osc.stop(ctx.currentTime + i * 0.14 + 0.3);
    });
  } catch (_) {}
}

function playCelebrationSound(spokenText = "") {
  if (!soundEnabled) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) {
      const ctx = new AudioCtx();
      [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "triangle";
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.001, ctx.currentTime + i * 0.12);
        gain.gain.exponentialRampToValueAtTime(0.16, ctx.currentTime + i * 0.12 + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.12 + 0.35);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + i * 0.12);
        osc.stop(ctx.currentTime + i * 0.12 + 0.38);
      });
    }
  } catch (_) {}

  try {
    if ("speechSynthesis" in window && spokenText) {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(spokenText);
      utter.rate = 1.0;
      utter.pitch = 1.1;
      window.speechSynthesis.speak(utter);
    }
  } catch (_) {}
}

function buildScarcityMessages(pool) {
  const list = tickets.filter((t) => t.poolId === pool?.id);
  const claimed = list.filter((t) => t.status !== "Available").length;
  const total = Number(pool?.totalTickets || list.length || 0);
  const remaining = Math.max(0, total - claimed);
  const title = pool?.title || "DS Draw";
  return {
    am: `${title} ላይ ${claimed} ቲኬት ተቆርጧል! ${remaining} ቲኬት ብቻ ነው የቀረው። እባክዎን አሁኑኑ በፍጥነት ቀሪውን ቲኬት በመቁረጥ የዕጣው ተጠቃሚ ይሁኑ!`,
    en: `${claimed} tickets are already claimed in ${title}! Only ${remaining} tickets left. Hurry up and claim your ticket before it sells out!`
  };
}

function speakAlert(alertObj, mode = $("alertLang")?.value || "am") {
  if (!alertObj) return;
  playAlarmTone();
  if (!soundEnabled || !("speechSynthesis" in window)) return;
  const parts = [];
  if (mode === "am" || mode === "both") {
    if (alertObj.am) parts.push({ text: alertObj.am, lang: "am-ET" });
  }
  if (mode === "en" || mode === "both") {
    if (alertObj.en) parts.push({ text: alertObj.en, lang: "en-US" });
  }
  if (!parts.length && (alertObj.am || alertObj.en)) {
    parts.push({ text: alertObj.am || alertObj.en, lang: "en-US" });
  }
  try {
    window.speechSynthesis.cancel();
    const voices = window.speechSynthesis.getVoices ? window.speechSynthesis.getVoices() : [];
    parts.forEach((p) => {
      const utter = new SpeechSynthesisUtterance(p.text);
      const matched = voices.find((v) => v.lang.toLowerCase().startsWith(p.lang.slice(0, 2)));
      if (matched) utter.voice = matched;
      utter.lang = matched?.lang || p.lang;
      utter.rate = 0.98;
      window.speechSynthesis.speak(utter);
    });
  } catch (_) {}
}

function showCelebratePopup(text) {
  $("celebrateText").textContent = text;
  $("celebrateModal").classList.add("open");
  playCelebrationSound(`Congratulations! ${text}`);
}

$("btnCloseCelebrate").addEventListener("click", () => $("celebrateModal").classList.remove("open"));
$("btnReplayCelebrate").addEventListener("click", () => {
  const poolWinners = winners.filter((w) => w.poolId === activePoolId);
  const latest = poolWinners[poolWinners.length - 1] || winners[winners.length - 1];
  const txt = latest
    ? `${latest.poolTitle}: 1ኛ ${latest.w1 || "-"}, 2ኛ ${latest.w2 || "-"}, 3ኛ ${latest.w3 || "-"}`
    : "እንኳን ደስ አለዎት! የDS Draw አሸናፊዎች ይፋ ሆነዋል።";
  showCelebratePopup(txt);
});

$("btnSoundToggle").addEventListener("click", () => {
  soundEnabled = !soundEnabled;
  $("btnSoundToggle").textContent = soundEnabled ? "🔊 ድምጽ: ON" : "🔇 ድምጽ: OFF";
});

function requireAdmin() {
  if (!isAdmin) { openAdminModal(); return false; }
  return true;
}

function switchPane(paneId) {
  document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b.dataset.pane === paneId));
  document.querySelectorAll(".pane").forEach((p) => p.classList.toggle("active", p.id === paneId));
}

function updateAdminUI() {
  $("adminTabBtn").style.display = isAdmin ? "inline-block" : "none";
  $("btnOpenAdminLogin").style.display = isAdmin ? "none" : "inline-block";
  $("btnAdminLogout").style.display = isAdmin ? "inline-block" : "none";
  $("adminSessionLabel").textContent = isAdmin ? `Admin: ${currentEmail}` : "";
  if (!isAdmin && $("adminPane").classList.contains("active")) switchPane("playPane");
}

function openAdminModal() {
  $("adminLoginError").textContent = "";
  $("adminEmailInput").value = ADMIN_EMAIL || "";
  $("adminPasswordInput").value = "";
  $("adminModal").classList.add("open");
  $("adminPasswordInput").focus();
}
function closeAdminModal() { $("adminModal").classList.remove("open"); }

function formatAuthError(err) {
  const code = err?.code || "auth-error";
  const map = {
    "auth/invalid-credential": "ኢሜይል ወይም Password ትክክል አይደለም",
    "auth/wrong-password": "Password ትክክል አይደለም",
    "auth/user-not-found": "ተጠቃሚ በFirebase Auth አልተገኘም",
    "auth/too-many-requests": "ብዙ ሙከራ ተደርጓል፤ Incognito ይሞክሩ",
    "auth/network-request-failed": "የኢንተርኔት ወይም Ad-Blocker ችግር አለ"
  };
  return `${map[code] || "መግቢያ አልተሳካም"} (${code})`;
}

$("btnOpenAdminLogin").addEventListener("click", openAdminModal);
$("btnCloseModal").addEventListener("click", closeAdminModal);
$("adminModal").addEventListener("click", (e) => { if (e.target === $("adminModal")) closeAdminModal(); });

$("btnNotif").addEventListener("click", () => {
  renderAlerts();
  $("alertModal").classList.add("open");
});
$("btnCloseAlertModal").addEventListener("click", () => $("alertModal").classList.remove("open"));
$("alertModal").addEventListener("click", (e) => {
  if (e.target === $("alertModal")) $("alertModal").classList.remove("open");
});

$("btnEnablePush").addEventListener("click", async () => {
  if (!("Notification" in window)) return alert("Push Notification አይደገፍም።");
  const p = await Notification.requestPermission();
  if (p === "granted") toast("Push Notification በርቷል ✅");
});

$("btnSpeakLatestAlert").addEventListener("click", () => {
  const sorted = [...alerts].sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
  const pool = pools.find((p) => p.id === activePoolId);
  const target = sorted[0] || (pool ? buildScarcityMessages(pool) : null);
  if (target) speakAlert(target);
});

async function publishAlert(amText, enText, voiceUrl = "") {
  if (!requireAdmin() || !db || !fs) return;
  const pool = pools.find((p) => p.id === activePoolId);
  const auto = buildScarcityMessages(pool);
  await fs.addDoc(fs.collection(db, "alerts"), {
    poolId: activePoolId || "",
    poolTitle: pool?.title || "DS Draw",
    am: (amText || "").trim() || auto.am,
    en: (enText || "").trim() || auto.en,
    voiceUrl: (voiceUrl || "").trim(),
    createdAtMs: Date.now()
  });
  toast("📣 ማስታወቂያ ተልኳል ✅");
}

$("btnSendScarcityAlert").addEventListener("click", () => {
  const pool = pools.find((p) => p.id === activePoolId);
  const auto = buildScarcityMessages(pool);
  publishAlert(auto.am, auto.en, $("alertVoiceUrl").value);
});

$("btnSendCustomAlert").addEventListener("click", () => {
  const am = $("alertAmInput").value.trim();
  const en = $("alertEnInput").value.trim();
  const voiceUrl = $("alertVoiceUrl").value.trim();
  if (!am && !en && !voiceUrl) return alert("ማስታወቂያ ወይም Voice Link ያስገቡ።");
  publishAlert(am, en, voiceUrl);
  $("alertAmInput").value = ""; $("alertEnInput").value = ""; $("alertVoiceUrl").value = "";
});

document.querySelectorAll(".tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    if (btn.dataset.pane === "adminPane" && !isAdmin) return openAdminModal();
    switchPane(btn.dataset.pane);
  });
});

document.querySelectorAll("[data-copy]").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const val = $(btn.dataset.copy).textContent.trim();
    try { await navigator.clipboard.writeText(val); } catch (_) {}
    toast(`ተቀድቷል: ${val}`);
  });
});

$("btnClearSelection").addEventListener("click", () => {
  selectedTicketIds = [];
  renderTickets();
});

$("btnSearchMyTickets").addEventListener("click", () => {
  const q = ($("myPhoneSearch").value || "").trim();
  const box = $("myTicketsResult");
  if (!q) { box.innerHTML = `<small class="muted">ስልክ ቁጥር ያስገቡ።</small>`; return; }
  const matches = tickets.filter((t) => (t.phone || "").includes(q));
  if (!matches.length) { box.innerHTML = `<small class="muted">ምንም ቲኬት አልተገኘም።</small>`; return; }
  box.innerHTML = matches.map((t) => {
    const pool = pools.find((p) => p.id === t.poolId);
    return `<div class="pay-row"><span><strong>${pool?.title || ""} · ${t.ticket}</strong></span><span class="badge ${t.paymentStatus === "Verified" ? "b-verified" : "b-pending"}">${t.paymentStatus}</span></div>`;
  }).join("");
});

$("adminSearch").addEventListener("input", renderAdminVerify);

$("btnCopyTelegramDigest").addEventListener("click", async () => {
  const pool = pools.find((p) => p.id === activePoolId);
  if (!pool) return;
  const list = tickets.filter((t) => t.poolId === pool.id);
  const avail = list.filter((t) => t.status === "Available").map((t) => t.ticket);
  const pending = list.filter((t) => t.status !== "Available").length;
  const text = [
    `🎰 *${pool.title}* (${pool.category || "ዕጣ"})`,
    `💰 ዋጋ: ${Number(pool.price || 0).toLocaleString()} ብር | 🎟️ ጠቅላላ: ${pool.totalTickets || list.length}`,
    `✅ ተይዟል/Pending: ${pending} | 🟢 ቀሪ: ${avail.length}`,
    `📋 ቀሪ ቲኬቶች: ${avail.slice(0, 80).join(", ")}${avail.length > 80 ? " ..." : ""}`,
    `💳 Telebirr: ${settings.payment?.telebirr || "-"} | eBirr: ${settings.payment?.ebirr || "-"} | CBE: ${settings.payment?.cbe || "-"}`
  ].join("\n");
  try { await navigator.clipboard.writeText(text); } catch (_) {}
  toast("✈️ Telegram Digest ተቀድቷል! በግሩፑ ይለጥፉ።");
});

$("btnExportCsv").addEventListener("click", () => {
  const pool = pools.find((p) => p.id === activePoolId);
  const list = tickets.filter((t) => t.poolId === activePoolId);
  const rows = [["Pool", "Ticket", "Status", "PaymentStatus", "Name", "Phone", "Method", "Ref"]];
  list.forEach((t) => {
    const pay = payments.find((p) => p.id === t.id);
    rows.push([
      pool?.title || t.poolId, t.ticket, t.status, t.paymentStatus,
      t.name || "", t.phone || "", pay?.paymentMethod || "", pay?.paymentRef || ""
    ]);
  });
  const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${pool?.id || "ds-draw"}-tickets.csv`;
  a.click();
  URL.revokeObjectURL(url);
  toast("📥 CSV ወርዷል ✅");
});

async function initFirebase() {
  if (!USE_FIREBASE) { $("modePill").textContent = "● Offline"; return; }
  if (!firebaseConfig?.apiKey || firebaseConfig.apiKey.startsWith("YOUR_")) {
    $("modePill").textContent = "● Config Needed";
    return;
  }

  try {
    const { initializeApp } = await import("https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js");
    fs = await import("https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js");
    authModule = await import("https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js");

    const app = initializeApp(firebaseConfig);
    db = fs.getFirestore(app);
    auth = authModule.getAuth(app);

    authModule.onAuthStateChanged(auth, (user) => {
      const expected = (ADMIN_EMAIL || "").toLowerCase();
      isAdmin = Boolean(user && (!expected || (user.email || "").toLowerCase() === expected));
      currentEmail = user?.email || "";
      updateAdminUI();
      subscribePayments();
    });

    const markLive = () => { $("modePill").textContent = "● Live"; };

    fs.onSnapshot(fs.doc(db, "settings", "payment"), (snap) => {
      markLive();
      if (snap.exists()) { settings = { ...settings, ...snap.data() }; renderSettings(); }
    }, () => { $("modePill").textContent = "● Rules/Net Check"; });

    fs.onSnapshot(fs.collection(db, "pools"), (snap) => {
      markLive();
      pools = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      if (!activePoolId && pools.length) activePoolId = pools[0].id;
      if (activePoolId && !pools.some((p) => p.id === activePoolId)) activePoolId = pools[0]?.id || null;
      renderPools(); renderTickets(); renderDrumBalls();
    });

    fs.onSnapshot(fs.collection(db, "tickets"), (snap) => {
      markLive();
      tickets = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.seq || 0) - (b.seq || 0));
      renderTickets(); renderDrumBalls();
    });

    fs.onSnapshot(fs.collection(db, "winners"), (snap) => {
      markLive();
      winners = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderWinners();
      if (winners.length) {
        const latest = winners[winners.length - 1];
        const wKey = latest.id || `${latest.poolId}-${latest.w1}-${latest.w2}-${latest.w3}`;
        if (lastCelebratedId && lastCelebratedId !== wKey) {
          showCelebratePopup(`${latest.poolTitle}: 1ኛ ${latest.w1 || "-"}, 2ኛ ${latest.w2 || "-"}, 3ኛ ${latest.w3 || "-"}`);
        }
        lastCelebratedId = wKey;
      }
    });

    fs.onSnapshot(fs.collection(db, "alerts"), (snap) => {
      alerts = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderAlerts();
      const sorted = [...alerts].sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
      const latest = sorted[0];
      if (latest && lastAlertId && lastAlertId !== latest.id) {
        toast(`🔔 ${latest.am || latest.en}`, "warn");
        speakAlert(latest);
      }
      if (latest) lastAlertId = latest.id;
    });

    fs.onSnapshot(fs.doc(db, "meta", "live_draw"), (snap) => {
      if (!snap.exists()) return;
      liveDrawState = snap.data();
      syncLiveDrawUI();
    });
  } catch (err) {
    $("modePill").textContent = "● Init Error";
    console.error(err);
  }
}

function subscribePayments() {
  if (unsubPayments) { unsubPayments(); unsubPayments = null; }
  if (!isAdmin || !db || !fs) { payments = []; renderAdminVerify(); return; }
  unsubPayments = fs.onSnapshot(fs.collection(db, "ticket_payments"), (snap) => {
    payments = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderAdminVerify();
  }, () => {});
}

$("adminLoginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!auth || !authModule) return;
  const email = $("adminEmailInput").value.trim();
  const password = $("adminPasswordInput").value;
  $("adminLoginError").textContent = "";
  try {
    const cred = await authModule.signInWithEmailAndPassword(auth, email, password);
    const expected = (ADMIN_EMAIL || "").toLowerCase();
    if (expected && (cred.user.email || "").toLowerCase() !== expected) {
      await authModule.signOut(auth);
      $("adminLoginError").textContent = "የአድሚን ፈቃድ የለውም።";
      return;
    }
    closeAdminModal();
    switchPane("adminPane");
    toast("የአስተዳዳሪ መግቢያ ተሳክቷል ✅");
  } catch (err) {
    $("adminLoginError").textContent = formatAuthError(err);
  }
});

$("btnResetPassword").addEventListener("click", async () => {
  const email = ($("adminEmailInput").value || ADMIN_EMAIL || "").trim();
  if (!email || !authModule) return;
  try {
    await authModule.sendPasswordResetEmail(auth, email);
    $("adminLoginError").textContent = `Reset email ወደ ${email} ተልኳል።`;
  } catch (err) {
    $("adminLoginError").textContent = formatAuthError(err);
  }
});

$("btnAdminLogout").addEventListener("click", async () => {
  await authModule.signOut(auth);
  toast("ወጥተዋል።");
});

// Bulk + 2-Step Hold (Ref optional; multi-ticket per phone allowed)
$("btnQuickClaim").addEventListener("click", async () => {
  if (!activePoolId) return alert("መጀመሪያ ዕጣ ይምረጡ።");
  if (!selectedTicketIds.length) return alert("ቢያንስ አንድ ቲኬት ይምረጡ።");
  const name = $("pName").value.trim();
  const phone = $("pPhone").value.trim();
  const paymentMethod = $("pMethod").value;
  const paymentRef = $("pRef").value.trim();
  if (!name || phone.length < 9) return alert("ስም እና ስልክ ያስገቡ።");

  const hasRef = paymentRef.length >= 3;
  const holdUntil = Date.now() + HOLD_MS;

  try {
    for (const ticketId of selectedTicketIds) {
      const tRef = fs.doc(db, "tickets", ticketId);
      const pRefDoc = fs.doc(db, "ticket_payments", ticketId);
      await fs.runTransaction(db, async (tx) => {
        const tSnap = await tx.get(tRef);
        if (!tSnap.exists() || tSnap.data().status !== "Available") {
          throw new Error(`${ticketId} ተይዟል።`);
        }
        tx.update(tRef, {
          status: hasRef ? "Claimed" : "Held",
          name, phone, holdUntil,
          paymentStatus: hasRef ? "Pending Verification" : "Awaiting Ref",
          claimedAt: fs.serverTimestamp()
        });
        tx.set(pRefDoc, {
          ticketId, poolId: tSnap.data().poolId, phone, paymentMethod,
          paymentRef: paymentRef || "", holdUntil, createdAt: fs.serverTimestamp()
        });
      });
    }
    $("pName").value = ""; $("pPhone").value = ""; $("pRef").value = "";
    const count = selectedTicketIds.length;
    selectedTicketIds = [];
    renderTickets();
    toast(hasRef ? `${count} ቲኬቶች ተልከዋል ✅` : `${count} ቲኬቶች ተይዘዋል (Manual Release ይጠብቃል) ⏱️`, "warn");
  } catch (err) {
    alert(err.message || "መያዝ አልተሳካም።");
  }
});

$("btnSaveSettings").addEventListener("click", async () => {
  if (!requireAdmin()) return;
  settings = {
    payment: { telebirr: $("cfgTelebirr").value.trim(), ebirr: $("cfgEbirr").value.trim(), cbe: $("cfgCbe").value.trim() },
    liveLinks: { telegram: $("cfgTg").value.trim(), tiktok: $("cfgTt").value.trim(), youtube: $("cfgYt").value.trim() }
  };
  await fs.setDoc(fs.doc(db, "settings", "payment"), settings, { merge: true });
  toast("ተቀምጧል ✅");
});

async function generateTicketsInChunks(poolId, total) {
  const CHUNK = 450;
  for (let start = 1; start <= total; start += CHUNK) {
    const end = Math.min(total, start + CHUNK - 1);
    const batch = fs.writeBatch(db);
    for (let i = start; i <= end; i++) {
      const code = "T-" + String(i).padStart(total >= 1000 ? 4 : 3, "0");
      batch.set(fs.doc(db, "tickets", `${poolId}_${code}`), {
        poolId, seq: i, ticket: code, status: "Available", paymentStatus: "None", name: "", phone: ""
      });
    }
    await batch.commit();
  }
}

$("btnSavePool").addEventListener("click", async () => {
  if (!requireAdmin()) return;
  const editId = $("poolEditId").value.trim();
  const existing = pools.find((p) => p.id === editId);
  if (existing?.locked) return alert("🔒 Verified ክፍያ ስላለው መቀየር አይቻልም።");

  const category = $("poolCategory").value;
  const title = $("poolTitle").value.trim() || `${category} ዕጣ`;
  const price = Math.max(1, Number($("poolPrice").value) || 500);
  const total = Math.max(1, Math.min(1000, Number($("poolTotal").value) || 100));
  const poolId = editId || `${category.replace(/\s+/g, "-").toLowerCase()}-${Date.now()}`;

  await fs.setDoc(fs.doc(db, "pools", poolId), {
    category, title, price, totalTickets: total,
    prize1: Number($("poolP1").value) || 10000,
    prize2: Number($("poolP2").value) || 3000,
    prize3: Number($("poolP3").value) || 1000,
    locked: existing?.locked || false,
    countdownEndsAt: existing?.countdownEndsAt || null,
    createdAt: existing?.createdAt || Date.now()
  }, { merge: true });

  if (!editId) {
    toast(`⏳ ${total} ቲኬቶች እየተፈጠሩ ነው...`, "warn");
    await generateTicketsInChunks(poolId, total);
  }
  activePoolId = poolId;
  selectedTicketIds = [];
  $("poolEditId").value = "";
  toast(`"${title}" ተፈጠረ ✅`);
});

$("btnClearPoolForm").addEventListener("click", () => {
  $("poolEditId").value = "";
  $("poolTitle").value = ""; $("poolPrice").value = ""; $("poolTotal").value = "";
  $("poolP1").value = ""; $("poolP2").value = ""; $("poolP3").value = "";
  ["poolCategory", "poolTitle", "poolPrice", "poolTotal", "poolP1", "poolP2", "poolP3", "btnSavePool"]
    .forEach((k) => { $(k).disabled = false; });
  $("poolLockNotice").textContent = "ነባር የቆረጡ ሰዎች ዕጣና ቲኬት ሳይነካ አዲስ ዕጣ ይፈጠራል።";
});

$("btnStart5Min").addEventListener("click", async () => {
  if (!requireAdmin() || !activePoolId) return;
  await fs.updateDoc(fs.doc(db, "pools", activePoolId), {
    countdownEndsAt: Date.now() + 5 * 60 * 1000
  });
  toast("⏱️ 5 ደቂቃ ቆጠራ ተጀምሯል!", "warn");
});

$("btnTriggerLiveDraw").addEventListener("click", async () => {
  if (!requireAdmin() || !activePoolId) return;
  const pool = pools.find((p) => p.id === activePoolId);
  const poolTickets = tickets.filter((t) => t.poolId === activePoolId);
  const verified = poolTickets.filter((t) => t.paymentStatus === "Verified");
  const source = verified.length >= 3 ? verified : poolTickets;
  if (!source.length) return alert("ቲኬት የለም።");

  const shuffled = [...source].sort(() => Math.random() - 0.5);
  const w1 = shuffled[0]?.ticket || "-";
  const w2 = shuffled[1]?.ticket || "-";
  const w3 = shuffled[2]?.ticket || "-";
  $("win1").value = w1; $("win2").value = w2; $("win3").value = w3;

  await fs.setDoc(fs.doc(db, "meta", "live_draw"), {
    poolId: activePoolId, poolTitle: pool?.title || "ዕጣ",
    spinningUntil: Date.now() + 6000, w1, w2, w3, updatedAt: Date.now()
  });
  switchPane("livePane");
});

window.verifyTicket = async (ticketId, action) => {
  if (!requireAdmin()) return;
  const t = tickets.find((x) => x.id === ticketId);
  if (!t) return;
  const batch = fs.writeBatch(db);
  if (action === "Verified") {
    batch.update(fs.doc(db, "tickets", ticketId), { paymentStatus: "Verified", status: "Claimed" });
    batch.update(fs.doc(db, "pools", t.poolId), { locked: true });
  } else {
    // Manual Release (ወደ ገበያ መመለስ)
    batch.update(fs.doc(db, "tickets", ticketId), {
      paymentStatus: "None", status: "Available", name: "", phone: "", holdUntil: null
    });
    batch.delete(fs.doc(db, "ticket_payments", ticketId));
  }
  await batch.commit();
  toast(`${t.ticket} — ${action === "Verified" ? "Verified ✅" : "Released ወደ ገበያ ♻️"}`);
};

window.sendTicketReminder = async (ticketId, stage = 1) => {
  if (!requireAdmin()) return;
  const t = tickets.find((x) => x.id === ticketId);
  if (!t) return;
  const pool = pools.find((p) => p.id === t.poolId);
  const am = stage === 1
    ? `🔔 ማሳሰቢያ (${pool?.title || "DS Draw"}): ${t.ticket} በስምዎ (${t.name || ""}) ተይዟል። እባክዎን የደረሰኝ ቁጥር ያስገቡ!`
    : `⚠️ ማስጠንቀቂያ: ${t.ticket} ክፍያ ካልገባ ከ5 ደቂቃ በኋላ ሊሰረዝ ይችላል!`;
  await fs.addDoc(fs.collection(db, "alerts"), {
    poolId: t.poolId, poolTitle: pool?.title || "DS Draw",
    targetPhone: t.phone || "", targetTicket: t.ticket,
    am, en: `Reminder for ${t.ticket}: please submit payment reference.`, createdAtMs: Date.now()
  });
  toast(`📣 Stage ${stage} reminder ለ ${t.ticket} ተልኳል`);
};

$("btnPublishWinners").addEventListener("click", async () => {
  if (!requireAdmin() || !activePoolId) return;
  const pool = pools.find((p) => p.id === activePoolId);
  const w1 = $("win1").value.trim(); const w2 = $("win2").value.trim(); const w3 = $("win3").value.trim();
  await fs.addDoc(fs.collection(db, "winners"), {
    poolId: activePoolId, poolTitle: pool?.title || "ዕጣ", w1, w2, w3, createdAt: new Date().toLocaleString()
  });
  await fs.setDoc(fs.doc(db, "meta", "live_draw"), {
    poolId: activePoolId, poolTitle: pool?.title || "ዕጣ", spinningUntil: 0, w1, w2, w3, updatedAt: Date.now()
  }, { merge: true });
  toast("🏆 አሸናፊዎች ይፋ ሆኑ!");
});

function syncLiveDrawUI() {
  if (!liveDrawState) return;
  $("livePoolLabel").textContent = liveDrawState.poolTitle || "ዕጣ";
  $("liveWin1").textContent = liveDrawState.w1 || "-";
  $("liveWin2").textContent = liveDrawState.w2 || "-";
  $("liveWin3").textContent = liveDrawState.w3 || "-";

  const remaining = (liveDrawState.spinningUntil || 0) - Date.now();
  const bottle = $("drumBottle");
  if (remaining > 0) {
    bottle.classList.add("spinning");
    $("liveDrawStatus").textContent = "● Spinning Live";
    if (spinTimer) clearInterval(spinTimer);
    spinTimer = setInterval(() => {
      const poolTickets = tickets.filter((t) => t.poolId === liveDrawState.poolId);
      const pick = poolTickets[Math.floor(Math.random() * poolTickets.length)];
      $("drumDisplay").textContent = pick?.ticket || "T-000";
    }, 90);
    setTimeout(() => {
      if (spinTimer) clearInterval(spinTimer);
      bottle.classList.remove("spinning");
      $("drumDisplay").textContent = liveDrawState.w1 || "T-001";
      $("liveDrawStatus").textContent = "● Winner Out";
      showCelebratePopup(`${liveDrawState.poolTitle || "ዕጣ"} — 1ኛ: ${liveDrawState.w1 || "-"}`);
    }, remaining);
  } else {
    bottle.classList.remove("spinning");
    $("drumDisplay").textContent = liveDrawState.w1 || "T-000";
    $("liveDrawStatus").textContent = "● Ready";
  }
}

function renderDrumBalls() {
  const list = tickets.filter((t) => t.poolId === activePoolId).slice(0, 24);
  $("drumTickets").innerHTML = list.map((t, i) => `<span class="drum-ball" style="--i:${i};">${t.ticket.replace("T-", "")}</span>`).join("");
}

function renderAlerts() {
  const box = $("alertList");
  if (!box) return;
  if (!alerts.length) { box.innerHTML = `<p class="muted">ገና ማስታወቂያ የለም።</p>`; return; }
  const sorted = [...alerts].sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
  box.innerHTML = sorted.map((a, idx) => `
    <article class="winner-item">
      <div class="card-head">
        <strong>${a.poolTitle || "DS Draw Alert"} ${a.targetTicket ? `· ${a.targetTicket}` : ""}</strong>
        <div class="row">
          ${a.voiceUrl ? `<a class="btn btn-teal btn-sm" href="${a.voiceUrl}" target="_blank" rel="noopener">🎙️ Voice</a>` : ""}
          <button type="button" class="btn btn-ghost btn-sm" onclick="replayAlertByIndex(${idx})">🔊 አሰማ</button>
        </div>
      </div>
      <p>${a.am || ""}</p>
      ${a.en ? `<small class="muted">${a.en}</small>` : ""}
    </article>
  `).join("");
}

window.replayAlertByIndex = (idx) => {
  const sorted = [...alerts].sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
  speakAlert(sorted[idx]);
};

function renderSettings() {
  $("payTelebirr").textContent = settings.payment?.telebirr || "-";
  $("payEbirr").textContent = settings.payment?.ebirr || "-";
  $("payCbe").textContent = settings.payment?.cbe || "-";
  $("cfgTelebirr").value = settings.payment?.telebirr || "";
  $("cfgEbirr").value = settings.payment?.ebirr || "";
  $("cfgCbe").value = settings.payment?.cbe || "";
  $("cfgTg").value = settings.liveLinks?.telegram || "";
  $("cfgTt").value = settings.liveLinks?.tiktok || "";
  $("cfgYt").value = settings.liveLinks?.youtube || "";
  const setL = (id, url) => { const a = $(id); const clean = (url || "").trim(); a.href = clean || "#"; a.classList.toggle("disabled", !clean); };
  setL("linkTg", settings.liveLinks?.telegram);
  setL("linkTt", settings.liveLinks?.tiktok);
  setL("linkYt", settings.liveLinks?.youtube);
}

function renderPools() {
  const box = $("poolChips");
  box.innerHTML = "";
  const sorted = [...pools].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  sorted.forEach((p) => {
    const b = document.createElement("button");
    b.className = "draw-chip" + (p.id === activePoolId ? " active" : "");
    b.textContent = `${p.title} (${Number(p.price || 0).toLocaleString()} ብር)`;
    b.addEventListener("click", () => {
      activePoolId = p.id; selectedTicketIds = [];
      renderPools(); renderTickets(); renderDrumBalls();
    });
    box.appendChild(b);
  });

  const pool = pools.find((p) => p.id === activePoolId);
  if (!pool) return;
  $("poolTitleView").textContent = pool.title;
  $("livePoolLabel").textContent = pool.title;
  $("stPrice").textContent = `${Number(pool.price || 0).toLocaleString()} ብር`;
  $("stTotal").textContent = pool.totalTickets || 0;
  $("prizeSummary").textContent = `1ኛ: ${Number(pool.prize1 || 0).toLocaleString()} · 2ኛ: ${Number(pool.prize2 || 0).toLocaleString()} · 3ኛ: ${Number(pool.prize3 || 0).toLocaleString()} ብር`;

  $("adminPoolList").innerHTML = sorted.map((p) => `
    <div class="pay-row">
      <div><strong>${p.title}</strong> <small class="muted">(${p.totalTickets || 0} · ${Number(p.price || 0).toLocaleString()} ብር)</small> ${p.locked ? '<span class="badge b-verified">🔒 Locked</span>' : ""}</div>
      <div class="row">
        <button class="btn btn-ghost btn-sm" onclick="focusPool('${p.id}')">ክፈት</button>
        <button class="btn btn-ghost btn-sm" onclick="selectEditPool('${p.id}')">${p.locked ? "View" : "Edit"}</button>
      </div>
    </div>
  `).join("");
}

window.focusPool = (id) => { activePoolId = id; selectedTicketIds = []; renderPools(); renderTickets(); renderDrumBalls(); };
window.selectEditPool = (id) => {
  const p = pools.find((x) => x.id === id);
  if (!p) return;
  activePoolId = p.id;
  $("poolEditId").value = p.id; $("poolCategory").value = p.category || "ልዩ ዕጣ";
  $("poolTitle").value = p.title; $("poolPrice").value = p.price; $("poolTotal").value = p.totalTickets;
  $("poolP1").value = p.prize1; $("poolP2").value = p.prize2; $("poolP3").value = p.prize3;
  const disabled = Boolean(p.locked);
  ["poolCategory", "poolTitle", "poolPrice", "poolTotal", "poolP1", "poolP2", "poolP3", "btnSavePool"].forEach((k) => { $(k).disabled = disabled; });
  $("poolLockNotice").textContent = disabled ? "🔒 Verified ክፍያ ስላለው መቀየር አይቻልም።" : "✏️ ማስተካከል ይቻላል።";
  renderPools(); renderTickets();
};

function renderTickets() {
  const list = tickets.filter((t) => t.poolId === activePoolId);
  $("stPending").textContent = list.filter((t) => t.paymentStatus === "Pending Verification" || t.paymentStatus === "Awaiting Ref").length;
  $("stVerified").textContent = list.filter((t) => t.paymentStatus === "Verified").length;

  const selCodes = selectedTicketIds.map((id) => tickets.find((t) => t.id === id)?.ticket).filter(Boolean);
  $("selectedTicketsLabel").textContent = selCodes.length ? `የተመረጡ ቲኬቶች (${selCodes.length}): ${selCodes.join(", ")}` : "የተመረጡ ቲኬቶች: ምንም";

  const grid = $("ticketGrid");
  grid.innerHTML = "";
  list.forEach((t) => {
    const b = document.createElement("button");
    b.textContent = t.ticket;
    b.className = "t-btn";
    if (t.paymentStatus === "Verified") { b.classList.add("verified"); b.disabled = true; }
    else if (t.status !== "Available") { b.classList.add("pending"); b.disabled = true; }
    else {
      if (selectedTicketIds.includes(t.id)) b.classList.add("selected");
      b.addEventListener("click", () => {
        if (selectedTicketIds.includes(t.id)) selectedTicketIds = selectedTicketIds.filter((x) => x !== t.id);
        else selectedTicketIds.push(t.id);
        renderTickets();
      });
    }
    grid.appendChild(b);
  });

  $("queueBody").innerHTML = list.filter((t) => t.status !== "Available").map((t) => {
    const overdue = t.status === "Held" && t.holdUntil && t.holdUntil < Date.now();
    return `
      <tr>
        <td><strong>${t.ticket}</strong></td>
        <td>${t.name || "-"}</td>
        <td>${t.paymentStatus}</td>
        <td><span class="badge ${t.paymentStatus === "Verified" ? "b-verified" : "b-pending"}">${overdue ? "Overdue (Hold)" : t.paymentStatus}</span></td>
      </tr>
    `;
  }).join("");

  renderAdminVerify();
}

function renderAdminVerify() {
  if (!isAdmin) return;
  const q = ($("adminSearch")?.value || "").trim().toLowerCase();
  const list = tickets.filter((t) => t.poolId === activePoolId && (t.status !== "Available" || t.paymentStatus === "Pending Verification"));
  const filtered = list.filter((t) => {
    if (!q) return true;
    const pay = payments.find((p) => p.id === t.id);
    return `${t.ticket} ${t.name || ""} ${t.phone || ""} ${pay?.paymentRef || ""}`.toLowerCase().includes(q);
  });

  $("adminVerifyBody").innerHTML = filtered.map((t) => {
    const pay = payments.find((p) => p.id === t.id);
    const overdue = t.status === "Held" && t.holdUntil && t.holdUntil < Date.now();
    return `
      <tr>
        <td><strong>${t.ticket}</strong></td>
        <td>${t.name || "-"}</td>
        <td>${t.phone || "-"} · ${pay ? `${pay.paymentMethod}: ${pay.paymentRef || "No Ref"}` : "-"}</td>
        <td><span class="badge ${t.paymentStatus === "Verified" ? "b-verified" : "b-pending"}">${overdue ? "Overdue" : t.paymentStatus}</span></td>
        <td class="row">
          <button class="btn btn-teal btn-sm" onclick="verifyTicket('${t.id}','Verified')">Verify</button>
          <button class="btn btn-danger btn-sm" onclick="verifyTicket('${t.id}','Release')">Release</button>
          <button class="btn btn-ghost btn-sm" onclick="sendTicketReminder('${t.id}',1)">📣 1</button>
          <button class="btn btn-ghost btn-sm" onclick="sendTicketReminder('${t.id}',2)">⚠️ 2</button>
        </td>
      </tr>
    `;
  }).join("");
}

function renderWinners() {
  $("winnersList").innerHTML = winners.length ? [...winners].reverse().map((w) => `
    <article class="winner-item">
      <strong>${w.poolTitle}</strong> <span class="muted">${w.createdAt || ""}</span>
      <div>🥇 1ኛ: <b>${w.w1 || "-"}</b> · 🥈 2ኛ: <b>${w.w2 || "-"}</b> · 🥉 3ኛ: <b>${w.w3 || "-"}</b></div>
    </article>
  `).join("") : `<p class="muted">ገና ውጤት አልወጣም።</p>`;
}

setInterval(() => {
  const pool = pools.find((p) => p.id === activePoolId);
  const badge = $("countdownBadge");
  if (!pool?.countdownEndsAt) { badge.textContent = "ዝግጁ"; badge.className = "countdown"; return; }
  const rem = pool.countdownEndsAt - Date.now();
  if (rem <= 0) { badge.textContent = "00:00 — ወጣ!"; badge.className = "countdown danger"; return; }
  const sec = Math.floor(rem / 1000);
  badge.textContent = `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;
  badge.className = sec < 60 ? "countdown danger" : sec < 300 ? "countdown warn" : "countdown";
}, 1000);

initFirebase();
