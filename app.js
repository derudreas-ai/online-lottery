import { USE_FIREBASE, firebaseConfig } from "./firebase-config.js";

const $ = (id) => document.getElementById(id);

const DEFAULT_STATE = {
  story: {
    id: "round-1",
    title: "ዙር #1 — ልዩ ዕጣ",
    totalTickets: 30,
    soldTickets: 22,
    endsAt: Date.now() + 6 * 60 * 1000,
    prizes: { 1: 10000, 2: 2000, 3: 1000 },
    alerted5: false,
    alerted1: false
  },
  alerts: [{ type: "info", message: "ወደ DS Story እንኳን በደህና መጡ!", time: new Date().toLocaleTimeString() }],
  winners: [{
    roundTitle: "ዙር #0 — የቀደመ ዕጣ",
    publishedAt: "ዛሬ",
    items: [
      { tier: 1, ticketCode: "T-007", amount: 10000 },
      { tier: 2, ticketCode: "T-019", amount: 2000 },
      { tier: 3, ticketCode: "T-003", amount: 1000 }
    ]
  }],
  news: [{
    title: "እንኳን ወደ የዜና እና ድምጽ ማዕከል መጡ",
    body: "እዚህ ጣውላ ወጣ፣ የ1ኛ/2ኛ/3ኛ ዕጣ ውጤቶች እና የድምጽ መልእክቶች ይለጠፋሉ።",
    audioUrl: null,
    time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
  }]
};

let state = loadState();
let unreadNews = 0;
let mediaRecorder = null;
let audioChunks = [];
let recordedBlob = null;
let recordedUrl = null;
let db = null;
let storage = null;

function loadState() {
  try {
    const saved = localStorage.getItem("ds_story_state_v2");
    if (saved) return JSON.parse(saved);
  } catch (_) {}
  return structuredClone(DEFAULT_STATE);
}

function saveState() {
  try { localStorage.setItem("ds_story_state_v2", JSON.stringify(state)); } catch (_) {}
}

async function initFirebaseIfEnabled() {
  if (!USE_FIREBASE) {
    $("liveStatus").textContent = "● Demo Mode (Local)";
    return;
  }
  const { initializeApp } = await import("https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js");
  const firestore = await import("https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js");
  const fstorage = await import("https://www.gstatic.com/firebasejs/10.12.2/firebase-storage.js");

  const app = initializeApp(firebaseConfig);
  db = { ...firestore, instance: firestore.getFirestore(app) };
  storage = { ...fstorage, instance: fstorage.getStorage(app) };
  $("liveStatus").textContent = "● Firebase Live";

  db.onSnapshot(db.doc(db.instance, "stories", "active"), (snap) => {
    if (snap.exists()) { state.story = { ...state.story, ...snap.data() }; renderAll(); }
  });
  db.onSnapshot(db.query(db.collection(db.instance, "news"), db.orderBy("createdAt", "desc")), (snap) => {
    state.news = snap.docs.map((d) => d.data()); renderNews();
  });
  db.onSnapshot(db.query(db.collection(db.instance, "winners"), db.orderBy("createdAt", "desc")), (snap) => {
    state.winners = snap.docs.map((d) => d.data()); renderWinners();
  });
}

function notify(message, type = "info") {
  const time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  state.alerts.unshift({ type, message, time });
  if (state.alerts.length > 30) state.alerts.pop();
  saveState();
  renderAlerts();

  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  toast.textContent = message;
  $("toastContainer").appendChild(toast);
  setTimeout(() => toast.remove(), 5000);

  if ("Notification" in window && Notification.permission === "granted") {
    new Notification("DS Story", { body: message });
  }
}

$("btnEnableNotif").addEventListener("click", async () => {
  if (!("Notification" in window)) return alert("ይህ ብራውዘር ማሳወቂያን አይደግፍም።");
  const perm = await Notification.requestPermission();
  if (perm === "granted") notify("የብራውዘር ማሳወቂያ በርቷል! ✅");
});

document.querySelectorAll(".tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".tab-pane").forEach((p) => p.classList.remove("active"));
    btn.classList.add("active");
    $(btn.dataset.tab).classList.add("active");
    if (btn.dataset.tab === "newsTab") { unreadNews = 0; $("newsUnread").textContent = "0"; }
  });
});

$("btnBuyTicket").addEventListener("click", async () => {
  const remaining = Math.max(0, state.story.totalTickets - state.story.soldTickets);
  if (remaining <= 0) return notify("ሁሉም ቲኬቶች ተሽጠው አልቀዋል!", "danger");

  const buyer = $("buyerName").value.trim() || "ተሳታፊ";
  const code = $("ticketCodeInput").value.trim() || `T-${String(state.story.soldTickets + 1).padStart(3, "0")}`;
  state.story.soldTickets += 1;
  const newRemaining = Math.max(0, state.story.totalTickets - state.story.soldTickets);
  saveState();
  renderAll();

  const msg = `🎟️ ቲኬት ${code} (${buyer}) ተቆርጧል — ${newRemaining} ቲኬት ቀርቷል።`;
  notify(msg, newRemaining <= 2 ? "danger" : "info");

  if (USE_FIREBASE && db) {
    await db.setDoc(db.doc(db.instance, "stories", "active"), { soldTickets: state.story.soldTickets }, { merge: true });
    await db.addDoc(db.collection(db.instance, "alerts"), { type: "TICKET_SOLD", message: msg, remaining: newRemaining, createdAt: db.serverTimestamp() });
  }
  $("ticketCodeInput").value = "";
});

setInterval(() => {
  const leftMs = state.story.endsAt - Date.now();
  const badge = $("countdownBadge");
  if (leftMs <= 0) { badge.textContent = "ተጠናቅቋል"; badge.className = "countdown-pill danger"; return; }
  const totalSec = Math.floor(leftMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  badge.textContent = `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  badge.className = mins < 1 ? "countdown-pill danger" : mins < 5 ? "countdown-pill warn" : "countdown-pill";

  if (totalSec <= 5 * 60 && totalSec > 4 * 60 && !state.story.alerted5) {
    state.story.alerted5 = true; saveState(); notify("⏰ ጨዋታው ሊያልቅ 5 ደቂቃ ብቻ ቀርቷል!", "warn");
  }
  if (totalSec <= 60 && !state.story.alerted1) {
    state.story.alerted1 = true; saveState(); notify("🚨 ጨዋታው ሊያልቅ 1 ደቂቃ ብቻ ቀርቷል!", "danger");
  }
}, 1000);

$("btnStartTimer").addEventListener("click", () => {
  const mins = Math.max(1, Number($("minutesDuration").value) || 6);
  state.story.endsAt = Date.now() + mins * 60 * 1000;
  state.story.alerted5 = false; state.story.alerted1 = false;
  saveState();
  notify(`⏱️ የቆጠራ ሰዓት ለ${mins} ደቂቃ ተጀምሯል።`, "info");
});

$("btnRecord").addEventListener("click", async () => {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    audioChunks = [];
    mediaRecorder = new MediaRecorder(stream);
    mediaRecorder.ondataavailable = (e) => audioChunks.push(e.data);
    mediaRecorder.onstop = () => {
      recordedBlob = new Blob(audioChunks, { type: "audio/webm" });
      recordedUrl = URL.createObjectURL(recordedBlob);
      $("voicePreview").src = recordedUrl;
      $("voicePreview").style.display = "block";
      $("recStatus").textContent = "ድምጽ ተቀርጿል ✅";
      stream.getTracks().forEach((t) => t.stop());
    };
    mediaRecorder.start();
    $("btnRecord").disabled = true; $("btnStop").disabled = false;
    $("recStatus").textContent = "እየተቀረጸ ነው... 🔴";
  } catch (_) {
    alert("ማይክሮፎን ማግኘት አልተቻለም። HTTPS/localhost ያስፈልጋል");
  }
});

$("btnStop").addEventListener("click", () => {
  if (mediaRecorder && mediaRecorder.state !== "inactive") mediaRecorder.stop();
  $("btnRecord").disabled = false; $("btnStop").disabled = true;
});

$("btnPublishNews").addEventListener("click", async () => {
  const title = $("newsTitle").value.trim() || "የዕጣ ማሳወቂያ";
  const body = $("newsBody").value.trim();
  const time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  let finalAudioUrl = recordedUrl;

  if (USE_FIREBASE && storage && recordedBlob) {
    const fileRef = storage.ref(storage.instance, `voice_notes/${Date.now()}.webm`);
    await storage.uploadBytes(fileRef, recordedBlob);
    finalAudioUrl = await storage.getDownloadURL(fileRef);
  }

  const post = { title, body, audioUrl: finalAudioUrl, time };
  state.news.unshift(post); unreadNews += 1; $("newsUnread").textContent = String(unreadNews);
  saveState(); renderNews();

  if (USE_FIREBASE && db) {
    await db.addDoc(db.collection(db.instance, "news"), { ...post, createdAt: db.serverTimestamp() });
  }
  notify(`📢 አዲስ ዜና: ${title}`, "info");
  $("newsTitle").value = ""; $("newsBody").value = "";
  recordedBlob = null; recordedUrl = null; $("voicePreview").style.display = "none"; $("recStatus").textContent = "ዝግጁ";
});

$("btnAnnounceWinners").addEventListener("click", async () => {
  const roundTitle = $("roundTitle").value.trim() || state.story.title;
  const items = [];
  for (const tier of [1, 2, 3]) {
    const ticketCode = $(`w${tier}Ticket`).value.trim();
    const amount = Number($(`w${tier}Amount`).value) || 0;
    if (ticketCode && amount > 0) items.push({ tier, ticketCode, amount });
  }
  if (!items.length) return alert("ቢያንስ የአንድ ዕጣ ቲኬት ቁጥር ያስገቡ።");

  const record = { roundTitle, publishedAt: new Date().toLocaleString(), items };
  state.winners.unshift(record); saveState(); renderWinners();

  if (USE_FIREBASE && db) {
    await db.addDoc(db.collection(db.instance, "winners"), { ...record, createdAt: db.serverTimestamp() });
  }
  notify(`🏆 ${roundTitle} ውጤት ይፋ ሆነ!`, "win");
});

$("btnClearAlerts").addEventListener("click", () => { state.alerts = []; saveState(); renderAlerts(); });

function renderAll() {
  const s = state.story;
  $("storyTitle").textContent = s.title;
  $("totalCount").textContent = s.totalTickets;
  $("soldCount").textContent = s.soldTickets;
  $("remainingCount").textContent = Math.max(0, s.totalTickets - s.soldTickets);
  $("prize1Label").textContent = `${Number(s.prizes[1]).toLocaleString()} ብር`;
  $("prize2Label").textContent = `${Number(s.prizes[2]).toLocaleString()} ብር`;
  $("prize3Label").textContent = `${Number(s.prizes[3]).toLocaleString()} ብር`;
  renderAlerts(); renderWinners(); renderNews();
}

function renderAlerts() {
  $("alertsFeed").innerHTML = state.alerts.map((a) => `<li class="${a.type}"><div>${a.message}</div><small>${a.time}</small></li>`).join("");
}

function renderWinners() {
  $("winnersList").innerHTML = state.winners.map((round) => {
    const tiersHtml = round.items.map((w) => `<div class="winner-tier prize-${w.tier}"><strong>${w.tier}ኛ ዕጣ</strong><div>ቲኬት: <b>${w.ticketCode}</b></div><div>${Number(w.amount).toLocaleString()} ብር</div></div>`).join("");
    return `<article class="winner-round"><div class="news-meta"><strong>${round.roundTitle}</strong><span>${round.publishedAt}</span></div><div class="winner-grid">${tiersHtml}</div></article>`;
  }).join("");
}

function renderNews() {
  $("newsList").innerHTML = state.news.map((n) => `
    <article class="news-card">
      <div class="news-meta"><strong>${n.title}</strong><span>${n.time}</span></div>
      ${n.body ? `<p>${n.body}</p>` : ""}
      ${n.audioUrl ? `<audio controls src="${n.audioUrl}"></audio>` : ""}
    </article>`).join("");
}

renderAll();
initFirebaseIfEnabled();
