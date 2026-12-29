import * as fb from "./firebase-config.js";

const $ = (id) => document.getElementById(id);
const STORAGE_KEY = "ds_draw_state_v1";
const LEGACY_KEYS = [
  STORAGE_KEY,
  "ds_draw_state",
  "ds_draw_v1",
  "dsDrawState",
  "DS_DRAW_STATE"
];

const SEED_POOL_10000 = {
  id: "pool-10000",
  category: "ልዩ ዕጣ",
  title: "10000",
  price: 1000,
  total: 15,
  p1: 0,
  p2: 0,
  p3: 0
};

const SEED_CLAIMS = [
  {
    id: "pool-10000-T-004",
    poolId: "pool-10000",
    ticket: "T-004",
    name: "ሄደን ተስፋዬ",
    phone: "",
    method: "Telebirr",
    ref: "TODAY-CLAIM",
    status: "pending"
  },
  {
    id: "pool-10000-T-011",
    poolId: "pool-10000",
    ticket: "T-011",
    name: "ቴዎድሮስ ክፍሌ",
    phone: "",
    method: "Telebirr",
    ref: "EXPORT-10000",
    status: "pending"
  },
  {
    id: "pool-10000-T-013",
    poolId: "pool-10000",
    ticket: "T-013",
    name: "ዮርዳኖስ አበጀ",
    phone: "",
    method: "Telebirr",
    ref: "EXPORT-10000",
    status: "pending"
  }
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
  pools: [SEED_POOL_10000],
  activePoolId: SEED_POOL_10000.id,
  selectedTickets: [],
  claims: SEED_CLAIMS,
  alerts: [],
  winnersByPool: {},
  countdownEnd: null,
  isAdmin: false,
  adminEmail: ""
};

function dedupByKey(items, keyFn) {
  const map = new Map();
  (items || []).forEach((item, idx) => {
    if (!item || typeof item !== "object") return;
    const key = keyFn(item, idx);
    if (!map.has(key)) map.set(key, item);
  });
  return [...map.values()];
}

function normalizeTicketCode(code = "") {
  const cleaned = String(code).trim().toUpperCase().replace(/^TKT-/, "T-");
  const match = cleaned.match(/^T-(\d+)$/);
  return match ? `T-${match[1].padStart(3, "0")}` : cleaned;
}

function recoverLegacyLocalData() {
  const merged = {
    settings: {},
    pools: [],
    claims: [],
    alerts: [],
    winnersByPool: {},
    activePoolId: null,
    countdownEnd: null,
    isAdmin: false,
    adminEmail: ""
  };

  for (const key of LEGACY_KEYS) {
    try {
      const raw = JSON.parse(localStorage.getItem(key) || "null");
      if (!raw || typeof raw !== "object") continue;
      merged.settings = { ...merged.settings, ...(raw.settings || {}) };
      merged.winnersByPool = { ...merged.winnersByPool, ...(raw.winnersByPool || {}) };
      if (Array.isArray(raw.pools)) merged.pools.push(...raw.pools);
      if (Array.isArray(raw.claims)) {
        merged.claims.push(
          ...raw.claims.map((c) => ({ ...c, ticket: normalizeTicketCode(c.ticket) }))
        );
      }
      if (Array.isArray(raw.alerts)) merged.alerts.push(...raw.alerts);
      if (raw.activePoolId && !merged.activePoolId) merged.activePoolId = raw.activePoolId;
      if (raw.countdownEnd && !merged.countdownEnd) merged.countdownEnd = raw.countdownEnd;
      if (raw.isAdmin) {
        merged.isAdmin = true;
        merged.adminEmail = raw.adminEmail || merged.adminEmail;
      }
    } catch {
      // Ignore malformed keys
    }
  }
  return merged;
}

function loadLocalState() {
  try {
    const recovered = recoverLegacyLocalData();
    const pools = dedupByKey([...recovered.pools, SEED_POOL_10000], (p, idx) => p.id || `pool-${idx}`);
    const claims = dedupByKey(
      [...recovered.claims, ...SEED_CLAIMS].map((c) => ({
        ...c,
        ticket: normalizeTicketCode(c.ticket)
      })),
      (c, idx) => `${c.poolId || "pool-10000"}::${c.ticket || idx}`
    );

    const next = {
      ...defaultState,
      ...recovered,
      settings: {
        ...defaultState.settings,
        ...Object.fromEntries(
          Object.entries(recovered.settings || {}).filter(([, v]) => String(v || "").trim() !== "")
        )
      },
      pools,
      claims,
      alerts: dedupByKey(recovered.alerts, (a, idx) => a.id || `alert-${idx}`),
      activePoolId: recovered.activePoolId || pools[0]?.id || SEED_POOL_10000.id,
      selectedTickets: []
    };

    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    return next;
  } catch {
    return structuredClone(defaultState);
  }
}

let state = loadLocalState();
let soundEnabled = true;
let lastClaimReceipt = "";

function saveLocalState() {
  const existing = recoverLegacyLocalData();
  const safeState = {
    ...state,
    pools: dedupByKey([...existing.pools, ...state.pools], (p, idx) => p.id || `pool-${idx}`),
    claims: dedupByKey(
      [...existing.claims, ...state.claims].map((c) => ({
        ...c,
        ticket: normalizeTicketCode(c.ticket)
      })),
      (c, idx) => `${c.poolId || "pool-10000"}::${c.ticket || idx}`
    ),
    alerts: dedupByKey([...existing.alerts, ...state.alerts], (a, idx) => a.id || `alert-${idx}`),
    winnersByPool: { ...existing.winnersByPool, ...state.winnersByPool }
  };
  state = {
    ...state,
    pools: safeState.pools,
    claims: safeState.claims,
    alerts: safeState.alerts,
    winnersByPool: safeState.winnersByPool
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(safeState));
}

async function syncFirestoreClaims(poolId, newClaims) {
  if (!fb.db || typeof fb.saveClaim !== "function") return;
  for (const c of newClaims) {
    await fb.saveClaim(poolId, c).catch(() => {});
  }
}

async function hydrateFromFirestore() {
  if (!fb.db || typeof fb.loadState !== "function") return;
  try {
    const remote = await fb.loadState();
    if (!remote || typeof remote !== "object") return;
    state.pools = dedupByKey([...(remote.pools || []), ...state.pools], (p, idx) => p.id || `pool-${idx}`);
    state.claims = dedupByKey(
      [...(remote.claims || []), ...state.claims].map((c) => ({
        ...c,
        ticket: normalizeTicketCode(c.ticket)
      })),
      (c, idx) => `${c.poolId || "pool-10000"}::${c.ticket || idx}`
    );
    state.settings = { ...defaultState.settings, ...(remote.settings || {}), ...state.settings };
    saveLocalState();
    renderAll();
    $("modePill").textContent = "● Live Sync";
  } catch {
    $("modePill").textContent = "● Local Mode";
  }
}

function toast(msg, type = "info") {
  const host = $("toasts");
  if (!host) return;
  const el = document.createElement("div");
  el.className = `toast toast-${type}`;
  el.textContent = msg;
  host.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

function setModalOpen(modalId, isOpen) {
  const el = $(modalId);
  if (!el) return;
  el.hidden = !isOpen;
  el.setAttribute("aria-hidden", String(!isOpen));
  el.classList.toggle("open", isOpen);
}

function switchPane(paneId) {
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.pane === paneId));
  document.querySelectorAll(".pane").forEach((p) => p.classList.toggle("active", p.id === paneId));
}

function ensureClaimReceiptNode() {
  const claimBtn = $("btnQuickClaim");
  if (!claimBtn || !claimBtn.parentElement) return null;
  let note = $("claimReceiptNote");
  if (!note) {
    note = document.createElement("div");
    note.id = "claimReceiptNote";
    note.className = "claim-receipt";
    note.hidden = true;
    claimBtn.insertAdjacentElement("afterend", note);
  }
  return note;
}

function setClaimButtonHidden(hidden, receiptText = "") {
  const claimBtn = $("btnQuickClaim");
  const note = ensureClaimReceiptNode();
  if (claimBtn) claimBtn.hidden = hidden;
  if (note) {
    if (hidden && receiptText) {
      note.textContent = receiptText;
      note.hidden = false;
    } else if (!hidden) {
      note.textContent = "";
      note.hidden = true;
    }
  }
}

async function runSaveAction({ btn, closeModalId, resetSelector, saveFn, onSuccess, errorTargetId }) {
  if (!btn || btn.disabled) return;
  const originalText = btn.textContent;
  btn.disabled = true;
  btn.textContent = btn.dataset.busyText || "Saving...";
  if (errorTargetId && $(errorTargetId)) $(errorTargetId).textContent = "";

  try {
    const result = await saveFn();
    if (resetSelector) {
      document
        .querySelectorAll(`${resetSelector} input:not([type="hidden"]), ${resetSelector} textarea`)
        .forEach((input) => {
          input.value = "";
        });
      if (resetSelector === "[data-pool-form]" && $("poolEditId")) {
        $("poolEditId").value = "";
      }
    }
    if (typeof onSuccess === "function") onSuccess(result);
    if (closeModalId) setModalOpen(closeModalId, false);
  } catch (err) {
    const msg = err?.message || "Save failed";
    if (errorTargetId && $(errorTargetId)) $(errorTargetId).textContent = msg;
    toast(msg, "error");
  } finally {
    btn.disabled = false;
    btn.textContent = originalText;
  }
}

function setLiveLink(elId, url) {
  const el = $(elId);
  if (!el) return;
  const clean = (url || "").trim();
  if (clean) {
    el.href = clean;
    el.classList.remove("disabled");
  } else {
    el.removeAttribute("href");
    el.classList.add("disabled");
  }
}

function getActivePool() {
  return state.pools.find((p) => p.id === state.activePoolId) || state.pools[0] || null;
}

function renderSettings() {
  const s = state.settings;
  $("payTelebirr").textContent = s.telebirr || "-";
  $("payEbirr").textContent = s.ebirr || "-";
  $("payCbe").textContent = s.cbe || "-";

  $("cfgTelebirr").value = s.telebirr || "";
  $("cfgEbirr").value = s.ebirr || "";
  $("cfgCbe").value = s.cbe || "";
  $("cfgTg").value = s.tg || "";
  $("cfgTt").value = s.tt || "";
  $("cfgYt").value = s.yt || "";

  setLiveLink("linkTg", s.tg);
  setLiveLink("linkTt", s.tt);
  setLiveLink("linkYt", s.yt);
}

function renderPoolsAndTickets() {
  const chips = $("poolChips");
  const pool = getActivePool();

  chips.innerHTML = state.pools
    .map(
      (p) =>
        `<button type="button" class="chip ${pool && p.id === pool.id ? "active" : ""}" data-pool-id="${p.id}">${p.category} · ${p.title}</button>`
    )
    .join("");

  chips.querySelectorAll("[data-pool-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.activePoolId = btn.dataset.poolId;
      state.selectedTickets = [];
      lastClaimReceipt = "";
      setClaimButtonHidden(false);
      saveLocalState();
      renderAll();
    });
  });

  if (!pool) return;

  const poolClaims = state.claims.filter((c) => c.poolId === pool.id);
  const takenCount = poolClaims.length;
  const remainingCount = Math.max(0, pool.total - takenCount);
  const verifiedCount = poolClaims.filter((c) => c.status === "verified").length;
  const takenMap = new Map(poolClaims.map((c) => [normalizeTicketCode(c.ticket), c]));

  $("poolTitleView").textContent = `${pool.category} — ${pool.title}`;
  $("livePoolLabel").textContent = pool.title;
  $("stPrice").textContent = String(pool.price);
  $("stTotal").textContent = String(pool.total);
  $("stPending").textContent = `${takenCount} (ቀሪ ${remainingCount})`;
  $("stVerified").textContent = String(verifiedCount);
  $("prizeSummary").textContent = `🥇 ${pool.p1 || 0} · 🥈 ${pool.p2 || 0} · 🥉 ${pool.p3 || 0}`;

  const selectedLabel = state.selectedTickets.length ? state.selectedTickets.join(", ") : "ምንም";
  $("selectedTicketsLabel").textContent = `የተመረጡ ቲኬቶች: ${selectedLabel}`;

  const grid = $("ticketGrid");
  grid.innerHTML = "";
  for (let i = 1; i <= pool.total; i++) {
    const code = `T-${String(i).padStart(3, "0")}`;
    const existing = takenMap.get(code);
    const isSelected = state.selectedTickets.includes(code);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `ticket ${existing ? existing.status : ""} ${isSelected ? "selected" : ""}`;
    btn.textContent = code;
    btn.disabled = Boolean(existing);
    btn.addEventListener("click", () => {
      if (state.selectedTickets.includes(code)) {
        state.selectedTickets = state.selectedTickets.filter((t) => t !== code);
      } else {
        state.selectedTickets.push(code);
      }
      if (state.selectedTickets.length > 0) {
        lastClaimReceipt = "";
        setClaimButtonHidden(false);
      }
      renderPoolsAndTickets();
    });
    grid.appendChild(btn);
  }

  $("queueBody").innerHTML = poolClaims
    .map((c) => `<tr><td>${c.ticket}</td><td>${c.name}</td><td>${c.method}</td><td>${c.status}</td></tr>`)
    .join("");

  if (lastClaimReceipt) {
    setClaimButtonHidden(true, lastClaimReceipt);
  }

  renderAdminPools();
  renderAdminVerify(pool.id);
  renderWinners();
}

function renderAdminPools() {
  const host = $("adminPoolList");
  if (!host) return;
  host.innerHTML = state.pools
    .map(
      (p) =>
        `<div class="row" style="justify-content:space-between;margin-bottom:6px;"><span>${p.title} (${p.total})</span><button type="button" class="btn btn-ghost btn-sm" data-select-pool="${p.id}">ምረጥ</button></div>`
    )
    .join("");
  host.querySelectorAll("[data-select-pool]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.activePoolId = btn.dataset.selectPool;
      state.selectedTickets = [];
      lastClaimReceipt = "";
      setClaimButtonHidden(false);
      saveLocalState();
      renderAll();
    });
  });
}

function renderAdminVerify(poolId) {
  const query = ($("adminSearch")?.value || "").trim().toLowerCase();
  const rows = state.claims.filter((c) => {
    if (poolId && c.poolId !== poolId) return false;
    if (!query) return true;
    return [c.ticket, c.name, c.phone, c.ref].some((v) => (v || "").toLowerCase().includes(query));
  });

  $("adminVerifyBody").innerHTML = rows
    .map(
      (c) => `
      <tr>
        <td>${c.ticket}</td>
        <td>${c.name}</td>
        <td>${c.phone || "-"} / ${c.ref || "-"}</td>
        <td>${c.status}</td>
        <td><button type="button" class="btn btn-teal btn-sm" data-verify-id="${c.id}">Verify</button></td>
      </tr>`
    )
    .join("");

  $("adminVerifyBody").querySelectorAll("[data-verify-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = state.claims.find((c) => c.id === btn.dataset.verifyId);
      if (!target) return;
      target.status = "verified";
      saveLocalState();
      renderPoolsAndTickets();
      toast(`${target.ticket} verified`, "success");
    });
  });
}

function renderWinners() {
  const pool = getActivePool();
  const win = (pool && state.winnersByPool[pool.id]) || { w1: "-", w2: "-", w3: "-" };
  $("liveWin1").textContent = win.w1 || "-";
  $("liveWin2").textContent = win.w2 || "-";
  $("liveWin3").textContent = win.w3 || "-";

  $("winnersList").innerHTML = Object.entries(state.winnersByPool)
    .map(([pid, w]) => {
      const p = state.pools.find((x) => x.id === pid);
      return `<div class="card"><strong>${p ? p.title : pid}</strong>: 🥇 ${w.w1 || "-"} · 🥈 ${w.w2 || "-"} · 🥉 ${w.w3 || "-"}</div>`;
    })
    .join("");
}

function renderAlerts() {
  $("alertList").innerHTML = state.alerts
    .slice()
    .reverse()
    .map((a) => `<div class="card"><strong>${a.am}</strong>${a.en ? `<div class="muted">${a.en}</div>` : ""}</div>`)
    .join("");
}

function renderAdminSession() {
  $("adminTabBtn").style.display = state.isAdmin ? "" : "none";
  $("btnOpenAdminLogin").style.display = state.isAdmin ? "none" : "";
  $("btnAdminLogout").style.display = state.isAdmin ? "" : "none";
  $("adminSessionLabel").textContent = state.isAdmin ? state.adminEmail || "Admin" : "";
}

function renderAll() {
  renderSettings();
  renderPoolsAndTickets();
  renderAlerts();
  renderAdminSession();
}

function speakAlert(text, lang = "am") {
  if (!soundEnabled || !("speechSynthesis" in window) || !text) return;
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = lang === "en" ? "en-US" : "am-ET";
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(utter);
}

document.querySelectorAll(".tab").forEach((tab) => tab.addEventListener("click", () => switchPane(tab.dataset.pane)));

document.querySelectorAll("[data-copy]").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const val = $(btn.dataset.copy)?.textContent || "";
    if (!val || val === "-") return;
    await navigator.clipboard?.writeText(val).catch(() => {});
    toast(`Copied: ${val}`, "success");
  });
});

$("btnQuickClaim").addEventListener("click", (e) => {
  runSaveAction({
    btn: e.currentTarget,
    resetSelector: "[data-claim-form]",
    saveFn: async () => {
      const pool = getActivePool();
      if (!pool) throw new Error("መጀመሪያ ዕጣ ይምረጡ");
      if (!state.selectedTickets.length) throw new Error("ቢያንስ አንድ ቲኬት ይምረጡ");
      const name = $("pName").value.trim();
      const phone = $("pPhone").value.trim();
      if (!name || !phone) throw new Error("ስም እና ስልክ ያስገቡ");

      const method = $("pMethod").value;
      const ref = $("pRef").value.trim();
      const status = ref ? "pending" : "held";
      const tickets = [...state.selectedTickets];
      const existingTickets = new Set(
        state.claims.filter((c) => c.poolId === pool.id).map((c) => normalizeTicketCode(c.ticket))
      );

      const added = [];
      for (const ticket of tickets) {
        if (existingTickets.has(ticket)) continue;
        const claim = {
          id: `${pool.id}-${ticket}-${Date.now()}`,
          poolId: pool.id,
          ticket,
          name,
          phone,
          method,
          ref,
          status
        };
        state.claims.push(claim);
        added.push(claim);
      }
      state.selectedTickets = [];
      saveLocalState();
      await syncFirestoreClaims(pool.id, added);
      return { tickets, status };
    },
    onSuccess: ({ tickets, status }) => {
      const label = status === "held" ? "ተይዘዋል (Hold)" : "ተልከዋል (Pending)";
      lastClaimReceipt = `✅ ${tickets.join(", ")} ${label}። አዲስ ቲኬት ለመምረጥ Grid ላይ ይጫኑ።`;
      renderPoolsAndTickets();
      setClaimButtonHidden(true, lastClaimReceipt);
      toast("ቲኬቶች ተይዘዋል / ተልከዋል", "success");
    }
  });
});

$("btnClearSelection").addEventListener("click", () => {
  state.selectedTickets = [];
  lastClaimReceipt = "";
  setClaimButtonHidden(false);
  renderPoolsAndTickets();
});

$("btnSearchMyTickets").addEventListener("click", () => {
  const q = $("myPhoneSearch").value.trim();
  const matches = state.claims.filter((c) => !q || (c.phone || "").includes(q));
  $("myTicketsResult").innerHTML = matches.length
    ? matches.map((m) => `<div class="muted">${m.ticket} · ${m.name} · ${m.status}</div>`).join("")
    : `<div class="muted">ምንም ቲኬት አልተገኘም</div>`;
});

$("btnSaveSettings").addEventListener("click", (e) => {
  runSaveAction({
    btn: e.currentTarget,
    saveFn: async () => {
      state.settings = {
        telebirr: $("cfgTelebirr").value.trim(),
        ebirr: $("cfgEbirr").value.trim(),
        cbe: $("cfgCbe").value.trim(),
        tg: $("cfgTg").value.trim(),
        tt: $("cfgTt").value.trim(),
        yt: $("cfgYt").value.trim()
      };
      saveLocalState();
    },
    onSuccess: () => {
      renderSettings();
      toast("የክፍያ አካውንቶች ተቀምጠዋል", "success");
    }
  });
});

$("btnSavePool").addEventListener("click", (e) => {
  runSaveAction({
    btn: e.currentTarget,
    resetSelector: "[data-pool-form]",
    saveFn: async () => {
      const title = $("poolTitle").value.trim();
      const price = Number($("poolPrice").value || 0);
      const total = Math.min(1000, Math.max(1, Number($("poolTotal").value || 0)));
      if (!title || !price || !total) throw new Error("የዕጣ ስም፣ ዋጋ እና ብዛት ያስገቡ");

      const pool = {
        id: $("poolEditId").value || `pool-${Date.now()}`,
        category: $("poolCategory").value,
        title,
        price,
        total,
        p1: Number($("poolP1").value || 0),
        p2: Number($("poolP2").value || 0),
        p3: Number($("poolP3").value || 0)
      };

      const idx = state.pools.findIndex((p) => p.id === pool.id);
      if (idx >= 0) state.pools[idx] = pool;
      else state.pools.unshift(pool);
      state.activePoolId = pool.id;
      saveLocalState();
      return pool;
    },
    onSuccess: (pool) => {
      renderPoolsAndTickets();
      toast(`ዕጣ "${pool.title}" ተፈጥሯል`, "success");
    }
  });
});

$("btnClearPoolForm").addEventListener("click", () => {
  document.querySelectorAll("[data-pool-form] input").forEach((i) => {
    i.value = "";
  });
});

$("btnStart5Min").addEventListener("click", () => {
  state.countdownEnd = Date.now() + 5 * 60 * 1000;
  saveLocalState();
  toast("5 ደቂቃ ቆጠራ ተጀምሯል", "info");
});

$("btnPublishWinners").addEventListener("click", (e) => {
  runSaveAction({
    btn: e.currentTarget,
    resetSelector: "[data-winners-form]",
    saveFn: async () => {
      const pool = getActivePool();
      if (!pool) throw new Error("መጀመሪያ ዕጣ ይምረጡ");
      const win = {
        w1: normalizeTicketCode($("win1").value),
        w2: normalizeTicketCode($("win2").value),
        w3: normalizeTicketCode($("win3").value)
      };
      state.winnersByPool[pool.id] = win;
      saveLocalState();
      return win;
    },
    onSuccess: (win) => {
      renderWinners();
      $("celebrateText").textContent = `🥇 ${win.w1 || "-"} · 🥈 ${win.w2 || "-"} · 🥉 ${win.w3 || "-"}`;
      setModalOpen("celebrateModal", true);
      toast("ውጤት ይፋ ሆኗል", "success");
    }
  });
});

function sendAlert(isScarcity, btn) {
  runSaveAction({
    btn,
    closeModalId: "alertModal",
    resetSelector: "[data-alert-form]",
    saveFn: async () => {
      const pool = getActivePool();
      const taken = pool ? state.claims.filter((c) => c.poolId === pool.id).length : 0;
      const remaining = pool ? Math.max(0, pool.total - taken) : 0;
      const am = isScarcity
        ? `${pool ? pool.title : "ዕጣ"}: ${remaining} ቲኬቶች ብቻ ቀርተዋል!`
        : $("alertAmInput").value.trim() || `${remaining} ቲኬቶች ቀርተዋል`;
      const en = $("alertEnInput").value.trim();
      const voiceUrl = $("alertVoiceUrl").value.trim();
      const alertItem = { id: Date.now(), am, en, voiceUrl };
      state.alerts.push(alertItem);
      saveLocalState();
      return alertItem;
    },
    onSuccess: (item) => {
      renderAlerts();
      speakAlert(item.am, $("alertLang")?.value || "am");
      toast("Alert ተልኳል", "success");
    }
  });
}

$("btnSendScarcityAlert").addEventListener("click", (e) => sendAlert(true, e.currentTarget));
$("btnSendCustomAlert").addEventListener("click", (e) => sendAlert(false, e.currentTarget));

$("btnOpenAdminLogin").addEventListener("click", () => setModalOpen("adminModal", true));
$("btnCloseModal").addEventListener("click", () => setModalOpen("adminModal", false));
$("btnNotif").addEventListener("click", () => setModalOpen("alertModal", true));
$("btnCloseAlertModal").addEventListener("click", () => setModalOpen("alertModal", false));
$("btnCloseCelebrate").addEventListener("click", () => setModalOpen("celebrateModal", false));

// Login resilient: uses Firebase Auth if configured, never deadlocks UI
$("adminLoginForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const submitBtn = e.currentTarget.querySelector('button[type="submit"]');
  runSaveAction({
    btn: submitBtn,
    closeModalId: "adminModal",
    errorTargetId: "adminLoginError",
    saveFn: async () => {
      const email = $("adminEmailInput").value.trim();
      const password = $("adminPasswordInput").value;
      if (!email || !password) throw new Error("Email እና Password ያስገቡ");
      if (typeof fb.loginAdmin === "function") {
        await fb.loginAdmin(email, password);
      }
      state.isAdmin = true;
      state.adminEmail = email;
      saveLocalState();
    },
    onSuccess: () => {
      $("adminPasswordInput").value = "";
      $("adminLoginError").textContent = "";
      renderAdminSession();
      switchPane("adminPane");
      toast("Admin ገብቷል", "success");
    }
  });
});

$("btnAdminLogout").addEventListener("click", async () => {
  if (typeof fb.logoutAdmin === "function") await fb.logoutAdmin().catch(() => {});
  state.isAdmin = false;
  state.adminEmail = "";
  saveLocalState();
  renderAdminSession();
  switchPane("playPane");
});

$("btnSoundToggle").addEventListener("click", (e) => {
  soundEnabled = !soundEnabled;
  e.currentTarget.textContent = `🔊 ድምጽ: ${soundEnabled ? "ON" : "OFF"}`;
});

$("btnSpeakLatestAlert").addEventListener("click", () => {
  const latest = state.alerts[state.alerts.length - 1];
  if (latest) speakAlert(latest.am, $("alertLang")?.value || "am");
});

$("btnExportCsv").addEventListener("click", () => {
  const lines = [
    "ticket,name,phone,method,ref,status",
    ...state.claims.map((c) => [c.ticket, c.name, c.phone, c.method, c.ref, c.status].join(","))
  ];
  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "ds-draw-claims.csv";
  a.click();
  URL.revokeObjectURL(url);
});

$("btnCopyTelegramDigest").addEventListener("click", async () => {
  const pool = getActivePool();
  const rows = state.claims.filter((c) => !pool || c.poolId === pool.id);
  const text = rows.map((c) => `${c.ticket} - ${c.name} (${c.status})`).join("\n") || "No claims";
  await navigator.clipboard?.writeText(text).catch(() => {});
  toast("Telegram digest copied", "success");
});

$("adminSearch").addEventListener("input", () => {
  const pool = getActivePool();
  renderAdminVerify(pool?.id);
});

setInterval(() => {
  if (!state.countdownEnd) return;
  const rem = Math.max(0, Math.floor((state.countdownEnd - Date.now()) / 1000));
  const m = String(Math.floor(rem / 60)).padStart(2, "0");
  const s = String(rem % 60).padStart(2, "0");
  $("countdownBadge").textContent = rem ? `${m}:${s}` : "ተጠናቋል";
}, 1000);

$("modePill").textContent = fb.db ? "● Live Ready" : "● Local Mode";
renderAll();
hydrateFromFirestore();
