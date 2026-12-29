import * as fb from "./firebase-config.js";

const $ = (id) => document.getElementById(id);
const STORAGE_KEY = "ds_draw_state_v1";
const THEME_KEY = "ds_draw_theme_v1";

const POOL_10000 = {
  id: "pool-10000",
  category: "ልዩ ዕጣ",
  title: "10000",
  price: 1000,
  total: 15,
  p1: 10000,
  p2: 2000,
  p3: 1000
};

const SEED_CLAIMS = [
  { id: "pool-10000_T-004", poolId: "pool-10000", ticket: "T-004", name: "ሄደን ተስፋዬ", phone: "", method: "Telebirr", status: "pending" },
  { id: "pool-10000_T-011", poolId: "pool-10000", ticket: "T-011", name: "ቴዎድሮስ ክፍሌ", phone: "", method: "Telebirr", status: "pending" },
  { id: "pool-10000_T-013", poolId: "pool-10000", ticket: "T-013", name: "ዮርዳኖስ አበጀ", phone: "", method: "Telebirr", status: "pending" }
];

const defaultState = {
  settings: {
    telebirr: "0938666679",
    ebirr: "0938666679",
    cbe: "1000645425287",
    tg: "",
    tt: "",
    yt: ""
  },
  pools: [POOL_10000],
  activePoolId: POOL_10000.id,
  selectedTickets: [],
  claims: SEED_CLAIMS,
  alerts: [],
  winnersByPool: {},
  countdownEnd: Date.now() + 5 * 60 * 1000,
  isAdmin: false,
  adminEmail: ""
};

function normCode(code = "") {
  const clean = String(code).trim().toUpperCase().replace(/^TKT-/, "T-");
  const m = clean.match(/^T-(\d+)$/);
  return m ? `T-${m[1].padStart(3, "0")}` : clean;
}

function privacyName(fullName = "") {
  const parts = String(fullName).trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "ተሳታፊ";
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts[1][0]}.`;
}

function maskSecret(val = "") {
  const s = String(val).trim();
  if (s.length <= 4) return "••••";
  return `${s.slice(0, 4)}••••${s.slice(-2)}`;
}

function loadState() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    if (!raw) return structuredClone(defaultState);
    const claimsMap = new Map();
    [...SEED_CLAIMS, ...(raw.claims || [])].forEach((c) => {
      const code = normCode(c.ticket);
      claimsMap.set(`${c.poolId || "pool-10000"}::${code}`, { ...c, ticket: code });
    });
    return {
      ...defaultState,
      ...raw,
      settings: { ...defaultState.settings, ...(raw.settings || {}) },
      pools: raw.pools?.length ? raw.pools : [POOL_10000],
      claims: [...claimsMap.values()],
      selectedTickets: []
    };
  } catch {
    return structuredClone(defaultState);
  }
}

let state = loadState();
let soundEnabled = true;
let lastClaimReceipt = "";

function saveLocal() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...state, selectedTickets: [] }));
}

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme || "light");
  localStorage.setItem(THEME_KEY, theme || "light");
  if ($("themeSelect")) $("themeSelect").value = theme || "light";
}

function toast(msg) {
  const host = $("toasts");
  if (!host) return;
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  host.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

function getActivePool() {
  return state.pools.find((p) => p.id === state.activePoolId) || state.pools[0] || POOL_10000;
}

function getRemainingTickets(pool) {
  const taken = new Set(
    state.claims.filter((c) => c.poolId === pool.id).map((c) => normCode(c.ticket))
  );
  const open = [];
  for (let i = 1; i <= pool.total; i++) {
    const code = `T-${String(i).padStart(3, "0")}`;
    if (!taken.has(code)) open.push(code);
  }
  return open;
}

function buildVerticalTelegramPost(pool, customAlert = "") {
  const open = getRemainingTickets(pool);
  const tgUrl = (state.settings.tg || "https://t.me").trim();
  const lines = [
    `🎰 ዕጣ ${pool.title} — ዋጋ ${pool.price} ብር`,
    `🥇 1ኛ: ${pool.p1} · 🥈 2ኛ: ${pool.p2} · 🥉 3ኛ: ${pool.p3}`,
    customAlert ? `📣 ${customAlert}` : `🟢 ቀሪ ቲኬቶች (${open.length}):`,
    ...open.map((t) => `• [${t}](${tgUrl}?text=${encodeURIComponent(`${pool.title} ${t}`)})` )
  ];
  return lines.join("\n");
}

function renderTelegramPreview() {
  const pool = getActivePool();
  const preview = $("telegramPostPreview");
  if (!preview || !pool) return;
  const open = getRemainingTickets(pool);
  const alertTxt = $("alertAmInput")?.value.trim();
  preview.innerHTML = [
    `<strong>🎰 ዕጣ ${pool.title} — ቀሪ ${open.length} ቲኬቶች</strong>`,
    alertTxt ? `<div>📣 ${alertTxt}</div>` : "",
    ...open.map((t) => `<div class="tg-link">🔗 ${t}</div>`)
  ].filter(Boolean).join("");
}

function setClaimButtonHidden(hidden, receiptText = "") {
  const btn = $("btnQuickClaim");
  if (!btn) return;
  btn.hidden = hidden;
  let note = $("claimReceiptNote");
  if (!note) {
    note = document.createElement("div");
    note.id = "claimReceiptNote";
    note.className = "claim-receipt";
    btn.insertAdjacentElement("afterend", note);
  }
  if (hidden && receiptText) {
    note.textContent = receiptText;
    note.hidden = false;
  } else {
    note.hidden = true;
  }
}

function renderAll() {
  const pool = getActivePool();
  $("payTelebirrMask").textContent = maskSecret(state.settings.telebirr);
  $("payEbirrMask").textContent = maskSecret(state.settings.ebirr);
  $("payCbeMask").textContent = maskSecret(state.settings.cbe);

  $("cfgTelebirr").value = state.settings.telebirr || "";
  $("cfgEbirr").value = state.settings.ebirr || "";
  $("cfgCbe").value = state.settings.cbe || "";
  $("cfgTg").value = state.settings.tg || "";
  $("cfgTt").value = state.settings.tt || "";
  $("cfgYt").value = state.settings.yt || "";

  [["linkTg", state.settings.tg], ["linkTt", state.settings.tt], ["linkYt", state.settings.yt]].forEach(([id, url]) => {
    const el = $(id);
    if (!el) return;
    if (url) { el.href = url; el.classList.remove("disabled"); }
    else { el.removeAttribute("href"); el.classList.add("disabled"); }
  });

  $("poolChips").innerHTML = state.pools
    .map((p) => `<button type="button" class="chip ${p.id === pool.id ? "active" : ""}" data-pid="${p.id}">${p.category} · ${p.title}</button>`)
    .join("");
  $("poolChips").querySelectorAll("[data-pid]").forEach((b) => {
    b.addEventListener("click", () => {
      state.activePoolId = b.dataset.pid;
      state.selectedTickets = [];
      lastClaimReceipt = "";
      setClaimButtonHidden(false);
      renderAll();
    });
  });

  const poolClaims = state.claims.filter((c) => c.poolId === pool.id);
  const takenMap = new Map(poolClaims.map((c) => [normCode(c.ticket), c]));
  const remaining = Math.max(0, pool.total - poolClaims.length);

  $("poolTitleView").textContent = `${pool.category} — ${pool.title}`;
  $("livePoolLabel").textContent = pool.title;
  $("stPrice").textContent = String(pool.price);
  $("stTotal").textContent = String(pool.total);
  $("stPending").textContent = `${poolClaims.length} / ${remaining}`;
  $("stVerified").textContent = String(poolClaims.filter((c) => c.status === "verified").length);
  $("p1Val").textContent = Number(pool.p1 || 10000).toLocaleString();
  $("p2Val").textContent = Number(pool.p2 || 2000).toLocaleString();
  $("p3Val").textContent = Number(pool.p3 || 1000).toLocaleString();

  $("selectedTicketsLabel").textContent = `የተመረጡ ቲኬቶች: ${state.selectedTickets.length ? state.selectedTickets.join(", ") : "ምንም"}`;

  const grid = $("ticketGrid");
  grid.innerHTML = "";
  for (let i = 1; i <= pool.total; i++) {
    const code = `T-${String(i).padStart(3, "0")}`;
    const claim = takenMap.get(code);
    const selected = state.selectedTickets.includes(code);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `ticket ${claim ? claim.status : ""} ${selected ? "selected" : ""}`;
    btn.textContent = code;
    btn.disabled = Boolean(claim);
    btn.addEventListener("click", () => {
      if (state.selectedTickets.includes(code)) {
        state.selectedTickets = state.selectedTickets.filter((t) => t !== code);
      } else {
        state.selectedTickets.push(code);
      }
      if (state.selectedTickets.length) {
        lastClaimReceipt = "";
        setClaimButtonHidden(false);
      }
      renderAll();
    });
    grid.appendChild(btn);
  }

  $("queueBody").innerHTML = poolClaims
    .map((c) => `<tr><td>${c.ticket}</td><td>${privacyName(c.name)}</td><td>${c.method}</td><td>${c.status}</td></tr>`)
    .join("");

  $("adminVerifyBody").innerHTML = poolClaims
    .map((c) => `<tr><td>${c.ticket}</td><td>${c.name}</td><td>${c.status}</td><td><button type="button" class="btn btn-teal btn-sm" data-verify="${c.id}">Verify</button></td></tr>`)
    .join("");
  $("adminVerifyBody").querySelectorAll("[data-verify]").forEach((b) => {
    b.addEventListener("click", async () => {
      const target = state.claims.find((x) => x.id === b.dataset.verify);
      if (!target) return;
      target.status = "verified";
      saveLocal();
      if (state.isAdmin && fb.verifyTicketLive) await fb.verifyTicketLive(target.id).catch(() => {});
      renderAll();
      toast(`${target.ticket} verified`);
    });
  });

  $("adminTabBtn").style.display = state.isAdmin ? "" : "none";
  $("btnOpenAdminLogin").style.display = state.isAdmin ? "none" : "";
  $("btnAdminLogout").style.display = state.isAdmin ? "" : "none";
  $("adminSessionLabel").textContent = state.isAdmin ? state.adminEmail : "";

  renderTelegramPreview();
  if (lastClaimReceipt) setClaimButtonHidden(true, lastClaimReceipt);
}

document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => {
  document.querySelectorAll(".tab").forEach((x) => x.classList.toggle("active", x === t));
  document.querySelectorAll(".pane").forEach((p) => p.classList.toggle("active", p.id === t.dataset.pane));
}));

$("themeSelect").addEventListener("change", (e) => applyTheme(e.target.value));

document.querySelectorAll("[data-copy-secret]").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const key = btn.dataset.copySecret;
    const raw = state.settings[key] || "";
    if (!raw) return;
    await navigator.clipboard?.writeText(raw).catch(() => {});
    toast(`${key.toUpperCase()} ሙሉ ቁጥር ተቀድቷል`);
  });
});

$("btnQuickClaim").addEventListener("click", async () => {
  const pool = getActivePool();
  if (!state.selectedTickets.length) return toast("ቢያንስ አንድ ቲኬት ይምረጡ");
  const name = $("pName").value.trim();
  const phone = $("pPhone").value.trim();
  if (!name || !phone) return toast("ስም እና ስልክ ያስገቡ");
  const method = $("pMethod").value;
  const ref = $("pRef").value.trim();
  const tickets = [...state.selectedTickets];

  for (const ticket of tickets) {
    const id = `${pool.id}_${ticket}`;
    state.claims.push({ id, poolId: pool.id, ticket, name, phone, method, status: "pending" });
    if (fb.claimTicketLive) {
      await fb.claimTicketLive({ ticketId: id, name, phone, paymentMethod: method, paymentRef: ref }).catch(() => {});
    }
  }

  state.selectedTickets = [];
  $("pName").value = "";
  $("pPhone").value = "";
  $("pRef").value = "";
  saveLocal();

  lastClaimReceipt = `✅ ${tickets.join(", ")} ተመዝግበዋል — አድሚኑ ክፍያ ሲያረጋግጥ ይጸድቃል።`;
  setClaimButtonHidden(true, lastClaimReceipt);
  state.countdownEnd = Date.now() + 5 * 60 * 1000;
  renderAll();
});

$("btnClearSelection").addEventListener("click", () => {
  state.selectedTickets = [];
  lastClaimReceipt = "";
  setClaimButtonHidden(false);
  renderAll();
});

$("btnSearchMyTickets").addEventListener("click", () => {
  const q = $("myPhoneSearch").value.trim();
  const hits = state.claims.filter((c) => q && (c.phone || "").includes(q));
  $("myTicketsResult").innerHTML = hits.length
    ? hits.map((h) => `<div class="muted">${h.ticket} · ${privacyName(h.name)} · ${h.status}</div>`).join("")
    : `<div class="muted">ምንም አልተገኘም</div>`;
});

$("btnSaveSettings").addEventListener("click", () => {
  state.settings = {
    telebirr: $("cfgTelebirr").value.trim(),
    ebirr: $("cfgEbirr").value.trim(),
    cbe: $("cfgCbe").value.trim(),
    tg: $("cfgTg").value.trim(),
    tt: $("cfgTt").value.trim(),
    yt: $("cfgYt").value.trim()
  };
  saveLocal();
  renderAll();
  toast("ተቀምጧል");
});

$("btnSendScarcityAlert").addEventListener("click", async () => {
  const pool = getActivePool();
  const msg = $("alertAmInput").value.trim() || `${getRemainingTickets(pool).length} ቲኬቶች ብቻ ቀርተዋል!`;
  state.alerts.push({ id: Date.now(), am: msg, post: buildVerticalTelegramPost(pool, msg) });
  saveLocal();
  if (state.isAdmin && fb.saveAlertsMeta) await fb.saveAlertsMeta(state.alerts).catch(() => {});
  if (soundEnabled && "speechSynthesis" in window) {
    const u = new SpeechSynthesisUtterance(msg);
    u.lang = "am-ET";
    speechSynthesis.speak(u);
  }
  renderAll();
  toast("Alert & Telegram post ተዘጋጅቷል");
});

$("btnCopyTelegramPost").addEventListener("click", async () => {
  const post = buildVerticalTelegramPost(getActivePool(), $("alertAmInput").value.trim());
  await navigator.clipboard?.writeText(post).catch(() => {});
  toast("Telegram vertical post ተቀድቷል");
});

$("btnOpenAdminLogin").addEventListener("click", () => { $("adminModal").hidden = false; });
$("btnCloseModal").addEventListener("click", () => { $("adminModal").hidden = true; });
$("btnNotif").addEventListener("click", () => {
  $("alertList").innerHTML = state.alerts.slice().reverse().map((a) => `<div class="card"><strong>${a.am}</strong><div class="tg-preview">${a.post || ""}</div></div>`).join("");
  $("alertModal").hidden = false;
});
$("btnCloseAlertModal").addEventListener("click", () => { $("alertModal").hidden = true; });

$("adminLoginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("adminLoginError").textContent = "";
  const email = $("adminEmailInput").value.trim();
  const pass = $("adminPasswordInput").value;
  try {
    await fb.loginAdmin(email, pass);
    state.isAdmin = true;
    state.adminEmail = email;
    saveLocal();
    $("adminModal").hidden = true;
    renderAll();
    toast("Admin ገብቷል");
  } catch (err) {
    $("adminLoginError").textContent = err?.message || "መግባት አልተቻለም";
  }
});

$("btnResetPassword").addEventListener("click", async () => {
  const email = $("adminEmailInput").value.trim() || "derudreams@gmail.com";
  await fb.resetAdminPassword(email).catch(() => {});
  toast("Reset email ተልኳል");
});

$("btnAdminLogout").addEventListener("click", async () => {
  await fb.logoutAdmin().catch(() => {});
  state.isAdmin = false;
  saveLocal();
  renderAll();
});

$("btnSoundToggle").addEventListener("click", (e) => {
  soundEnabled = !soundEnabled;
  e.target.textContent = `🔊 ድምጽ: ${soundEnabled ? "ON" : "OFF"}`;
});

$("btnExportCsv").addEventListener("click", () => {
  const csv = ["ticket,name,method,status", ...state.claims.map((c) => `${c.ticket},${c.name},${c.method},${c.status}`)].join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  a.download = "ds-draw-claims.csv";
  a.click();
});

setInterval(() => {
  const rem = Math.max(0, Math.floor((state.countdownEnd - Date.now()) / 1000));
  $("countdownBadge").textContent = `${String(Math.floor(rem / 60)).padStart(2, "0")}:${String(rem % 60).padStart(2, "0")}`;
}, 1000);

applyTheme(localStorage.getItem(THEME_KEY) || "light");
renderAll();

if (fb.db && fb.subscribeLive) {
  $("modePill").textContent = "● Live Sync";
  fb.subscribeLive((remote) => {
    if (remote.pools?.length) state.pools = remote.pools;
    if (Object.keys(remote.settings || {}).length) state.settings = { ...state.settings, ...remote.settings };
    if (remote.alerts?.length) state.alerts = remote.alerts;
    if (remote.tickets?.length) {
      const remoteClaims = remote.tickets
        .filter((t) => t.status && t.status !== "Available")
        .map((t) => ({
          id: t.id,
          poolId: t.poolId || "pool-10000",
          ticket: normCode(t.ticket || t.id.split("_").pop()),
          name: t.name || "ተሳታፊ",
          phone: "",
          method: "Telebirr",
          status: (t.paymentStatus || "").toLowerCase().includes("verified") ? "verified" : "pending"
        }));
      const map = new Map(SEED_CLAIMS.map((c) => [`${c.poolId}::${c.ticket}`, c]));
      remoteClaims.forEach((c) => map.set(`${c.poolId}::${c.ticket}`, c));
      state.claims = [...map.values()];
    }
    saveLocal();
    renderAll();
  });
} else {
  $("modePill").textContent = "● Local Mode";
}
