import * as fb from "./firebase-config.js";

const $ = (id) => document.getElementById(id);
const STORAGE_KEY = "ds_draw_state_v1";
const THEME_KEY = "ds_draw_theme_v1";
const SOLD_OUT_COUNTDOWN_MS = 5 * 60 * 1000;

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
  { id: "pool-10000_T-004", poolId: "pool-10000", ticket: "T-004", name: "ሄደን ተ.", phone: "", method: "Telebirr", status: "pending" },
  { id: "pool-10000_T-011", poolId: "pool-10000", ticket: "T-011", name: "ቴዎድሮስ ክ.", phone: "", method: "Telebirr", status: "pending" },
  { id: "pool-10000_T-013", poolId: "pool-10000", ticket: "T-013", name: "ዮርዳኖስ አ.", phone: "", method: "Telebirr", status: "pending" }
];

const HOPPER_COLORS = [
  "#d97706", "#2563eb", "#0f766e", "#db2777",
  "#7c3aed", "#ea580c", "#16a34a", "#0284c7"
];

function escapeHtml(value = "") {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isSafeHttpUrl(url = "") {
  try {
    const u = new URL(String(url).trim());
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

function cloneObj(obj) {
  try {
    if (typeof structuredClone === "function") return structuredClone(obj);
  } catch {}
  return JSON.parse(JSON.stringify(obj));
}

function isValidPool(p) {
  return Boolean(p && (p.title || p.category || Number.isFinite(Number(p.price))));
}

const defaultState = {
  settings: {
    telebirr: "0938666679",
    ebirr: "0938666679",
    cbe: "1000645425287",
    telebirrMask: "0938••••79",
    ebirrMask: "0938••••79",
    cbeMask: "1000••••87",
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
  countdownEndsByPool: {},
  isAdmin: false,
  adminEmail: ""
};

function normCode(code = "") {
  const clean = String(code).trim().toUpperCase().replace(/^TKT-/, "T-");
  const m = clean.match(/^T?-?(\d+)$/);
  return m ? `T-${m[1].padStart(3, "0")}` : clean;
}

function shortDigits(code = "") {
  const m = normCode(code).match(/(\d+)$/);
  return m ? m[1].padStart(3, "0") : code;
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
    if (!raw) return cloneObj(defaultState);
    const claimsMap = new Map();
    [...SEED_CLAIMS, ...(raw.claims || [])].forEach((c) => {
      const code = normCode(c.ticket);
      claimsMap.set(`${c.poolId || "pool-10000"}::${code}`, { ...c, ticket: code });
    });
    const cleanSavedPools = (raw.pools || []).filter(isValidPool);
    const pools = (cleanSavedPools.length ? cleanSavedPools : [POOL_10000]).map((p) =>
      p.id === POOL_10000.id ? { ...POOL_10000, ...p, total: Math.max(15, Number(p.total) || 15) } : p
    );
    const countdownEndsByPool =
      raw.countdownEndsByPool && typeof raw.countdownEndsByPool === "object"
        ? { ...raw.countdownEndsByPool }
        : {};
    return {
      ...cloneObj(defaultState),
      ...raw,
      settings: { ...defaultState.settings, ...(raw.settings || {}) },
      pools,
      claims: [...claimsMap.values()],
      countdownEndsByPool,
      selectedTickets: []
    };
  } catch {
    return cloneObj(defaultState);
  }
}

let state = loadState();
let soundEnabled = true;
let lastClaimReceipt = "";
let isDrawing = false;
let countdownAlertedFor = "";
let deepLinkApplied = false;
let userPickedTickets = false;

function saveLocal() {
  try {
    const safeState = {
      ...state,
      selectedTickets: [],
      claims: state.claims.map(({ phone, ...rest }) => rest)
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(safeState));
  } catch {}
}

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme || "light");
  try { localStorage.setItem(THEME_KEY, theme || "light"); } catch {}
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

function setModePill(mode, detail = "") {
  const pill = $("modePill");
  if (!pill) return;
  const current = pill.dataset.mode || "";
  if (mode === "live") {
    pill.textContent = "● Live Sync";
    pill.dataset.mode = "live";
  } else if (mode === "error" && current !== "live") {
    pill.textContent = "● Sync Error";
    pill.dataset.mode = "error";
  } else if (mode === "connecting" && current !== "live") {
    pill.textContent = "• Connecting";
    pill.dataset.mode = "connecting";
  } else if (mode !== "live" && current !== "live") {
    pill.textContent = "● Local Mode";
    pill.dataset.mode = "local";
  }
  pill.title = detail || mode;
}

function switchTab(paneId) {
  const panes = [...document.querySelectorAll(".pane")];
  const target = $(paneId) || panes[0];
  document.querySelectorAll(".tab").forEach((x) => {
    x.classList.toggle("active", Boolean(target && x.dataset.pane === target.id));
  });
  panes.forEach((p) => p.classList.toggle("active", p === target));
}

function getActivePool() {
  return state.pools.find((p) => p.id === state.activePoolId && isValidPool(p)) || state.pools.find(isValidPool) || POOL_10000;
}

function getPoolClaims(pool) {
  return state.claims.filter((c) => c.poolId === pool.id);
}

function isPoolSoldOut(pool, poolClaims = getPoolClaims(pool)) {
  const totalTickets = Math.max(1, Number(pool.total) || 15);
  return poolClaims.length >= totalTickets;
}

function getPoolSoldOutCountdownEnd(pool, poolClaims = getPoolClaims(pool)) {
  const map = state.countdownEndsByPool || (state.countdownEndsByPool = {});
  if (!isPoolSoldOut(pool, poolClaims)) {
    if (map[pool.id]) {
      delete map[pool.id];
      saveLocal();
    }
    return null;
  }
  if (!map[pool.id]) {
    map[pool.id] = Date.now() + SOLD_OUT_COUNTDOWN_MS;
    saveLocal();
  }
  return Number(map[pool.id]);
}

function syncCountdownBadge() {
  const badge = $("countdownBadge");
  if (!badge) return;
  const pool = getActivePool();
  const poolClaims = getPoolClaims(pool);

  if (!isPoolSoldOut(pool, poolClaims)) {
    badge.textContent = "Sold-out 05:00";
    badge.title = "Starts automatically once all tickets are sold";
    return;
  }

  const endAt = getPoolSoldOutCountdownEnd(pool, poolClaims);
  const rem = Math.max(0, Math.floor((endAt - Date.now()) / 1000));
  badge.textContent = `${String(Math.floor(rem / 60)).padStart(2, "0")}:${String(rem % 60).padStart(2, "0")}`;
  badge.title = "All tickets sold — 5-minute draw countdown active";

  const alertKey = `${pool.id}:${endAt}`;
  if (rem === 0 && countdownAlertedFor !== alertKey) {
    countdownAlertedFor = alertKey;
    toast("⏰ ሁሉም ቲኬት ተሽጦ የ5 ደቂቃ ቆጠራ አልቋል! Live Draw ይጀምሩ።");
  }
}

function getRemainingTickets(pool) {
  const taken = new Set(getPoolClaims(pool).map((c) => normCode(c.ticket)));
  const open = [];
  for (let i = 1; i <= Number(pool.total || 15); i++) {
    const code = `T-${String(i).padStart(3, "0")}`;
    if (!taken.has(code)) open.push(code);
  }
  return open;
}

function getAppBaseUrl() {
  const clean = `${window.location.origin}${window.location.pathname}`;
  return clean.endsWith("/") ? clean : clean.replace(/\/[^/]*$/, "/");
}

function buildTicketDeepLink(pool, ticketCode) {
  const base = getAppBaseUrl();
  const params = new URLSearchParams({
    pool: pool.id,
    ticket: normCode(ticketCode)
  });
  return `${base}?${params.toString()}`;
}

function buildVerticalTelegramPost(pool, customAlert = "") {
  const open = getRemainingTickets(pool);
  const appUrl = getAppBaseUrl();
  const heading =
    open.length === 1
      ? "🔥 የመጨረሻ 1 ቁጥር ብቻ ቀርቷል! ቁጥሩን ነክተው ይቁረጡ："
      : `🟢 ቀሪ ቁጥሮች (${open.length}) — ቁጥሩን ነክተው ይቁረጡ:`;

  return [
    `🎰 ዕጣ ${pool.title} — ዋጋ ${pool.price} ብር`,
    `🥇 1ኛ: ${pool.p1} · 🥈 2ኛ: ${pool.p2} · 🥉 3ኛ: ${pool.p3}`,
    customAlert ? `📣 ${customAlert}` : heading,
    ...open.map((t) => `• [${shortDigits(t)}](${buildTicketDeepLink(pool, t)})`),
    `🎟️ [ሙሉ ዕጣ ለመክፈት እዚህ ይጫኑ](${appUrl})`
  ].join("\n");
}

function applyDeepLinkSelection(force = false) {
  if (deepLinkApplied && !force) return;
  const params = new URLSearchParams(window.location.search);
  const poolParam = params.get("pool");
  const ticketParam = params.get("ticket");
  if (!poolParam && !ticketParam) return;

  if (poolParam && state.pools.some((p) => p.id === poolParam && isValidPool(p))) {
    state.activePoolId = poolParam;
  }

  switchTab("pane-tickets");

  if (ticketParam) {
    const code = normCode(ticketParam);
    const pool = getActivePool();
    const isTaken = state.claims.some(
      (c) => c.poolId === pool.id && normCode(c.ticket) === code
    );
    if (!isTaken && !userPickedTickets) {
      state.selectedTickets = [code];
      setTimeout(() => {
        ($("pName") || $("claimForm"))?.scrollIntoView({ behavior: "smooth", block: "center" });
        $("pName")?.focus();
      }, 120);
      toast(`${shortDigits(code)} ተመርጧል — ስምና ስልክ አስገብተው ይቁረጡ`);
    } else if (isTaken && !deepLinkApplied) {
      toast(`${shortDigits(code)} ቀድሞ ተይዟል፤ ሌላ ቁጥር ይምረጡ`);
    }
  }
  deepLinkApplied = true;
}

function renderTelegramPreview() {
  const pool = getActivePool();
  const preview = $("telegramPostPreview");
  if (!preview || !pool || !state.isAdmin) return;
  const open = getRemainingTickets(pool);
  const alertTxt = $("alertAmInput")?.value.trim();
  const statusLine =
    open.length === 1
      ? `<div class="tg-link">🔥 የመጨረሻ 1 ቁጥር ብቻ ቀርቷል!</div>`
      : "";
  preview.innerHTML = [
    `<strong>🎰 ዕጣ ${escapeHtml(pool.title)} — ቀሪ ${open.length} ቁጥሮች</strong>`,
    statusLine,
    alertTxt ? `<div>📣 ${escapeHtml(alertTxt)}</div>` : "",
    ...open.map((t) => {
      const href = escapeHtml(buildTicketDeepLink(pool, t));
      return `<div class="tg-link">• <a href="${href}">${escapeHtml(shortDigits(t))}</a></div>`;
    })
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

function fairPick(list) {
  if (!list.length) return null;
  const n = list.length;
  const maxValid = Math.floor(0x100000000 / n) * n;
  const buf = new Uint32Array(1);
  let x = 0;
  do {
    crypto.getRandomValues(buf);
    x = buf[0];
  } while (x >= maxValid);
  return list[x % n];
}

async function computeAuditHash(payload) {
  if (!crypto?.subtle) return "";
  const raw = new TextEncoder().encode(JSON.stringify(payload));
  const digest = await crypto.subtle.digest("SHA-256", raw);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
}

function renderHopperBalls(pool, activeCode = "", swirling = false) {
  const host = $("hopperBalls");
  if (!host) return;
  const total = Math.min(500, Math.max(15, Number(pool?.total) || 15));
  const count = Math.min(28, total);
  const codes = Array.from({ length: count }, (_, i) => {
    const num = Math.floor((i * total) / count) + 1;
    return `T-${String(Math.min(total, num)).padStart(3, "0")}`;
  });
  if (activeCode && !codes.includes(activeCode)) codes[0] = activeCode;

  host.innerHTML = codes
    .map((code, idx) => {
      const color = HOPPER_COLORS[idx % HOPPER_COLORS.length];
      const angle = (idx / count) * Math.PI * 2;
      const radiusX = swirling ? 36 : 30;
      const radiusY = swirling ? 34 : 28;
      const left = Math.max(6, Math.min(82, 44 + Math.cos(angle) * radiusX));
      const top = Math.max(10, Math.min(76, 44 + Math.sin(angle) * radiusY));
      const activeClass = code === activeCode ? "pop-active" : "";
      const dur = swirling ? "0.45s" : "1.6s";
      return `<span class="hopper-ball ${activeClass}" style="left:${left}%;top:${top}%;background:${color};animation-duration:${dur};">${escapeHtml(code)}</span>`;
    })
    .join("");
}

function renderWinnersBoard(pool) {
  const w = state.winnersByPool?.[pool.id] || {};
  const fmt = (item) => (item ? `${item.ticket} · ${privacyName(item.name)}` : "-");
  if ($("liveWin1")) $("liveWin1").textContent = fmt(w.tier1);
  if ($("liveWin2")) $("liveWin2").textContent = fmt(w.tier2);
  if ($("liveWin3")) $("liveWin3").textContent = fmt(w.tier3);

  if ($("winnersList")) {
    const rows = [1, 2, 3]
      .map((t) => {
        const item = w[`tier${t}`];
        if (!item) return "";
        const proof = item.auditHash ? ` <small class="muted">(#${escapeHtml(item.auditHash)})</small>` : "";
        return `<div class="card"><strong>${t}ኛ ሽልማት:</strong> ${escapeHtml(item.ticket)} — ${escapeHtml(privacyName(item.name))}${proof}</div>`;
      })
      .filter(Boolean);
    $("winnersList").innerHTML = rows.length ? rows.join("") : `<p class="muted">ገና አሸናፊ አልተመዘገበም።</p>`;
  }
}

function openWinnerModal(tier, prize, winner) {
  const modal = $("winnerModal");
  const body = $("winnerModalBody");
  if (!modal || !body) return;
  body.innerHTML = `
    <div class="muted">${tier}ኛ ሽልማት (${Number(prize).toLocaleString()} ብር)</div>
    <div class="winner-code-big">${escapeHtml(winner.ticket)}</div>
    <div style="font-size:1.2rem;font-weight:800;">${escapeHtml(privacyName(winner.name))}</div>
    ${winner.auditHash ? `<small class="muted">Audit ID: #${escapeHtml(winner.auditHash)} · Pool: ${escapeHtml(String(winner.eligibleCount ?? "-"))}</small>` : ""}
    <button id="btnConfirmWinnerClose" type="button" class="btn btn-primary">እሺ አረጋግጥ</button>
  `;
  modal.hidden = false;
  $("btnConfirmWinnerClose")?.addEventListener("click", () => { modal.hidden = true; }, { once: true });
}

function renderAll() {
  const pool = getActivePool();
  if ($("payTelebirrMask")) {
    $("payTelebirrMask").textContent = state.settings.telebirrMask || maskSecret(state.settings.telebirr);
  }
  if ($("payEbirrMask")) {
    $("payEbirrMask").textContent = state.settings.ebirrMask || maskSecret(state.settings.ebirr);
  }
  if ($("payCbeMask")) {
    $("payCbeMask").textContent = state.settings.cbeMask || maskSecret(state.settings.cbe);
  }

  if (state.isAdmin) {
    if ($("cfgTelebirr")) $("cfgTelebirr").value = state.settings.telebirr || "";
    if ($("cfgEbirr")) $("cfgEbirr").value = state.settings.ebirr || "";
    if ($("cfgCbe")) $("cfgCbe").value = state.settings.cbe || "";
  }
  if ($("cfgTg")) $("cfgTg").value = state.settings.tg || "";
  if ($("cfgTt")) $("cfgTt").value = state.settings.tt || "";
  if ($("cfgYt")) $("cfgYt").value = state.settings.yt || "";

  [["linkTg", state.settings.tg], ["linkTt", state.settings.tt], ["linkYt", state.settings.yt]].forEach(([id, url]) => {
    const el = $(id);
    if (!el) return;
    if (isSafeHttpUrl(url)) {
      el.href = url;
      el.classList.remove("disabled");
    } else {
      el.removeAttribute("href");
      el.classList.add("disabled");
    }
  });

  if ($("poolChips")) {
    const validPools = state.pools.filter(isValidPool);
    $("poolChips").innerHTML = validPools
      .map((p) => {
        const cat = escapeHtml(p.category || "ዕጣ");
        const title = escapeHtml(p.title || p.id);
        const price = Number.isFinite(Number(p.price)) ? ` (${Number(p.price)} ብር)` : "";
        return `<button type="button" class="chip ${p.id === pool.id ? "active" : ""}" data-pid="${escapeHtml(p.id)}">${cat} · ${title}${escapeHtml(price)}</button>`;
      })
      .join("");
    $("poolChips").querySelectorAll("[data-pid]").forEach((b) => {
      b.addEventListener("click", () => {
        state.activePoolId = b.dataset.pid;
        state.selectedTickets = [];
        userPickedTickets = false;
        lastClaimReceipt = "";
        setClaimButtonHidden(false);
        renderAll();
      });
    });
  }

  const poolClaims = getPoolClaims(pool);
  const takenMap = new Map(poolClaims.map((c) => [normCode(c.ticket), c]));
  const totalTickets = Math.max(1, Number(pool.total) || 15);
  const remaining = Math.max(0, totalTickets - poolClaims.length);

  if (isPoolSoldOut(pool, poolClaims)) {
    getPoolSoldOutCountdownEnd(pool, poolClaims);
  } else if (state.countdownEndsByPool?.[pool.id]) {
    delete state.countdownEndsByPool[pool.id];
    saveLocal();
  }

  if ($("poolTitleView")) $("poolTitleView").textContent = `${pool.category || "ዕጣ"} — ${pool.title || pool.id}`;
  if ($("livePoolLabel")) $("livePoolLabel").textContent = pool.title || pool.id;
  if ($("stPrice")) $("stPrice").textContent = String(pool.price ?? 0);
  if ($("stTotal")) $("stTotal").textContent = String(totalTickets);
  if ($("stPending")) $("stPending").textContent = `${poolClaims.length} / ${remaining}`;
  if ($("stVerified")) $("stVerified").textContent = String(poolClaims.filter((c) => c.status === "verified").length);
  if ($("p1Val")) $("p1Val").textContent = Number(pool.p1 || 10000).toLocaleString();
  if ($("p2Val")) $("p2Val").textContent = Number(pool.p2 || 2000).toLocaleString();
  if ($("p3Val")) $("p3Val").textContent = Number(pool.p3 || 1000).toLocaleString();
  if ($("selectedTicketsLabel")) {
    $("selectedTicketsLabel").textContent = `የተመረጡ ቲኬቶች: ${state.selectedTickets.length ? state.selectedTickets.join(", ") : "ምንም"}`;
  }

  const grid = $("ticketGrid");
  if (grid) {
    grid.innerHTML = "";
    for (let i = 1; i <= totalTickets; i++) {
      const code = `T-${String(i).padStart(3, "0")}`;
      const claim = takenMap.get(code);
      const selected = state.selectedTickets.includes(code);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `ticket ${claim ? claim.status : ""} ${selected ? "selected" : ""}`;
      btn.style.animationDelay = `${(i % 6) * 0.28}s`;
      btn.textContent = code;
      btn.disabled = Boolean(claim);
      btn.addEventListener("click", () => {
        userPickedTickets = true;
        state.selectedTickets = state.selectedTickets.includes(code)
          ? state.selectedTickets.filter((t) => t !== code)
          : [...state.selectedTickets, code];
        if (state.selectedTickets.length) {
          lastClaimReceipt = "";
          setClaimButtonHidden(false);
        }
        renderAll();
      });
      grid.appendChild(btn);
    }
  }

  if ($("queueBody")) {
    $("queueBody").innerHTML = poolClaims
      .map((c) => `<tr><td>${escapeHtml(c.ticket)}</td><td>${escapeHtml(privacyName(c.name))}</td><td>${escapeHtml(c.method || "Telebirr")}</td><td>${escapeHtml(c.status)}</td></tr>`)
      .join("");
  }

  if ($("adminVerifyBody")) {
    $("adminVerifyBody").innerHTML = poolClaims
      .map((c) => `<tr><td>${escapeHtml(c.ticket)}</td><td>${escapeHtml(c.name)}</td><td>${escapeHtml(c.status)}</td><td><button type="button" class="btn btn-teal btn-sm" data-verify="${escapeHtml(c.id)}">Verify</button></td></tr>`)
      .join("");
    $("adminVerifyBody").querySelectorAll("[data-verify]").forEach((b) => {
      b.addEventListener("click", async () => {
        if (!state.isAdmin) return toast("Admin authorization required");
        const target = state.claims.find((x) => x.id === b.dataset.verify);
        if (!target) return;
        target.status = "verified";
        saveLocal();
        if (fb.verifyTicketLive) await fb.verifyTicketLive(target.id).catch(() => {});
        renderAll();
        toast(`${target.ticket} verified`);
      });
    });
  }

  if ($("adminTabBtn")) $("adminTabBtn").style.display = state.isAdmin ? "" : "none";
  if ($("adminOnlyTgBox")) $("adminOnlyTgBox").style.display = state.isAdmin ? "" : "none";
  if ($("btnOpenAdminLogin")) $("btnOpenAdminLogin").style.display = state.isAdmin ? "none" : "";
  if ($("btnAdminLogout")) $("btnAdminLogout").style.display = state.isAdmin ? "" : "none";
  if ($("adminSessionLabel")) $("adminSessionLabel").textContent = state.isAdmin ? state.adminEmail : "";

  syncCountdownBadge();
  renderTelegramPreview();
  renderWinnersBoard(pool);
  renderHopperBalls(pool, "", false);
  if (lastClaimReceipt) setClaimButtonHidden(true, lastClaimReceipt);
}

document.addEventListener("click", (e) => {
  const tab = e.target.closest(".tab");
  if (tab?.dataset?.pane) switchTab(tab.dataset.pane);
});

$("btnOpenAdminLogin")?.addEventListener("click", () => { if ($("adminModal")) $("adminModal").hidden = false; });
$("btnCloseModal")?.addEventListener("click", () => { if ($("adminModal")) $("adminModal").hidden = true; });
$("btnNotif")?.addEventListener("click", () => {
  if ($("alertList")) {
    $("alertList").innerHTML = state.alerts
      .slice()
      .reverse()
      .map((a) => `<div class="card"><strong>${escapeHtml(a.am || "")}</strong><div class="tg-preview">${escapeHtml(a.post || "")}</div></div>`)
      .join("");
  }
  if ($("alertModal")) $("alertModal").hidden = false;
});
$("btnCloseAlertModal")?.addEventListener("click", () => { if ($("alertModal")) $("alertModal").hidden = true; });
$("btnCloseWinnerModal")?.addEventListener("click", () => { if ($("winnerModal")) $("winnerModal").hidden = true; });

$("themeSelect")?.addEventListener("change", (e) => applyTheme(e.target.value));
$("alertAmInput")?.addEventListener("input", () => renderTelegramPreview());

document.querySelectorAll("[data-copy-secret]").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const key = btn.dataset.copySecret;
    const raw = state.isAdmin
      ? state.settings[key]
      : state.settings[`${key}Mask`] || maskSecret(state.settings[key]);
    if (!raw) return;
    await navigator.clipboard?.writeText(raw).catch(() => {});
    toast(state.isAdmin ? `${key.toUpperCase()} ሙሉ ቁጥር ተቀድቷል` : `${key.toUpperCase()} ቁጥር ተቀድቷል`);
  });
});

$("claimForm")?.addEventListener("submit", (e) => e.preventDefault());

$("btnQuickClaim")?.addEventListener("click", async () => {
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
    state.claims.push({ id, poolId: pool.id, ticket, name: privacyName(name), method, status: "pending" });
    if (fb.claimTicketLive) {
      await fb.claimTicketLive({ poolId: pool.id, ticket, ticketId: id, name, phone, paymentMethod: method, paymentRef: ref }).catch(() => {});
    }
  }

  state.selectedTickets = [];
  userPickedTickets = false;
  $("pName").value = ""; $("pPhone").value = ""; $("pRef").value = "";
  if (isPoolSoldOut(pool)) {
    getPoolSoldOutCountdownEnd(pool);
  }
  saveLocal();
  lastClaimReceipt = `✅ ${tickets.join(", ")} ተመዝግበዋል — አድሚኑ ክፍያ ሲያረጋግጥ ይጸድቃል።`;
  setClaimButtonHidden(true, lastClaimReceipt);
  renderAll();
});

$("btnClearSelection")?.addEventListener("click", () => {
  state.selectedTickets = [];
  userPickedTickets = false;
  lastClaimReceipt = "";
  setClaimButtonHidden(false);
  renderAll();
});

$("btnSearchMyTickets")?.addEventListener("click", () => {
  const q = $("myPhoneSearch").value.trim();
  const hits = state.claims.filter((c) => q && (c.phone || "").includes(q));
  $("myTicketsResult").innerHTML = hits.length
    ? hits.map((h) => `<div class="muted">${escapeHtml(h.ticket)} · ${escapeHtml(privacyName(h.name))} · ${escapeHtml(h.status)}</div>`).join("")
    : `<div class="muted">ምንም አልተገኘም</div>`;
});

$("btnSaveSettings")?.addEventListener("click", async () => {
  if (!state.isAdmin) return toast("ቅንብር መቀየር የአድሚኑ ብቻ ስልጣን ነው");
  state.settings = {
    ...state.settings,
    telebirr: $("cfgTelebirr").value.trim(),
    ebirr: $("cfgEbirr").value.trim(),
    cbe: $("cfgCbe").value.trim(),
    tg: $("cfgTg").value.trim(),
    tt: $("cfgTt").value.trim(),
    yt: $("cfgYt").value.trim()
  };
  saveLocal();
  if (fb.saveSettingsLive) await fb.saveSettingsLive(state.settings).catch(() => {});
  renderAll();
  toast("ተቀምጧል");
});

$("btnSendScarcityAlert")?.addEventListener("click", async () => {
  if (!state.isAdmin) return toast("Alert መላክ የአድሚኑ ብቻ ስልጣን ነው");
  const pool = getActivePool();
  const msg = $("alertAmInput").value.trim() || `${getRemainingTickets(pool).length} ቁጥሮች ብቻ ቀርተዋል!`;
  state.alerts.push({ id: Date.now(), am: msg, post: buildVerticalTelegramPost(pool, msg) });
  saveLocal();
  if (fb.saveAlertsMeta) await fb.saveAlertsMeta(state.alerts).catch(() => {});
  if (soundEnabled && "speechSynthesis" in window) {
    const u = new SpeechSynthesisUtterance(msg); u.lang = "am-ET"; speechSynthesis.speak(u);
  }
  renderAll(); toast("Alert & Telegram post ተዘጋጅቷል");
});

$("btnCopyTelegramPost")?.addEventListener("click", async () => {
  if (!state.isAdmin) return toast("የTelegram post መቅዳት የአድሚኑ ብቻ ስልጣን ነው");
  const post = buildVerticalTelegramPost(getActivePool(), $("alertAmInput").value.trim());
  await navigator.clipboard?.writeText(post).catch(() => {});
  toast("Telegram vertical post ተቀድቷል");
});

$("adminLoginForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  $("adminLoginError").textContent = "";
  try {
    const email = $("adminEmailInput").value.trim();
    await fb.loginAdmin(email, $("adminPasswordInput").value);
    state.isAdmin = true; state.adminEmail = email; saveLocal();
    $("adminModal").hidden = true; renderAll(); toast("Admin ገብቷል");
  } catch (err) { $("adminLoginError").textContent = err?.message || "መግባት አልተቻለም"; }
});

$("btnResetPassword")?.addEventListener("click", async () => {
  try { await fb.resetAdminPassword($("adminEmailInput").value.trim() || "derudreams@gmail.com"); toast("Reset email ተልኳል"); }
  catch (err) { toast(err?.message || "Reset መላክ አልተቻለም"); }
});

$("btnAdminLogout")?.addEventListener("click", async () => {
  await fb.logoutAdmin().catch(() => {});
  state.isAdmin = false; state.adminEmail = ""; saveLocal(); renderAll();
});

$("btnSoundToggle")?.addEventListener("click", (e) => {
  soundEnabled = !soundEnabled;
  e.target.textContent = `🔊 ድምጽ: ${soundEnabled ? "ON" : "OFF"}`;
});

$("btnExportCsv")?.addEventListener("click", () => {
  if (!state.isAdmin) return toast("CSV ማውጣት የአድሚኑ ብቻ ስልጣን ነው");
  const csv = ["ticket,name,method,status", ...state.claims.map((c) => `${c.ticket},${c.name},${c.method},${c.status}`)].join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  a.download = "ds-draw-claims.csv"; a.click();
});

$("btnStartLiveDraw")?.addEventListener("click", async () => {
  if (!state.isAdmin) return toast("Live Draw መጀመር የአድሚኑ ብቻ ስልጣን ነው");
  if (isDrawing) return;
  const pool = getActivePool();
  const poolClaims = getPoolClaims(pool);
  const verifiedClaims = poolClaims.filter((c) => c.status === "verified");
  const sourceClaims = verifiedClaims.length ? verifiedClaims : poolClaims;
  if (!sourceClaims.length) return toast("ለዚህ ዕጣ የተቆረጠ/የተረጋገጠ ቲኬት የለም");

  const tier = Number($("drawTierSelect")?.value || 1);
  const seconds = 10;
  const prizeMap = { 1: pool.p1 || 10000, 2: pool.p2 || 2000, 3: pool.p3 || 1000 };

  const currentWinners = state.winnersByPool?.[pool.id] || {};
  const alreadyWon = new Set(
    [currentWinners.tier1?.ticket, currentWinners.tier2?.ticket, currentWinners.tier3?.ticket].filter(Boolean)
  );
  const eligible = sourceClaims.filter((c) => !alreadyWon.has(c.ticket));
  const candidates = eligible.length ? eligible : sourceClaims;

  const chosenBase = fairPick(candidates);
  const nonce = crypto.getRandomValues(new Uint32Array(1))[0];
  const auditHash = await computeAuditHash({
    poolId: pool.id,
    tier,
    tickets: candidates.map((c) => c.ticket).sort(),
    winner: chosenBase.ticket,
    nonce
  });
  const chosen = { ...chosenBase, auditHash, eligibleCount: candidates.length, drawnAt: Date.now() };

  isDrawing = true;
  const display = $("drumTicketDisplay");
  const status = $("liveDrawStatus");
  const sub = $("drumSubtitle");
  if (status) status.textContent = "● 10s Flask Swirling";
  display?.classList.remove("won");
  display?.classList.add("spinning");

  const start = Date.now();
  await new Promise((resolve) => {
    const tick = () => {
      const elapsed = (Date.now() - start) / 1000;
      const sample = fairPick(candidates);
      if (display) {
        display.textContent = sample.ticket;
        display.style.background = `linear-gradient(135deg, ${fairPick(HOPPER_COLORS)}, #0f172a)`;
      }
      renderHopperBalls(pool, sample.ticket, elapsed < 9);
      if (sub) {
        const phase = elapsed < 6 ? "በጠርሙሱ ውስጥ እየተሽከረከረ ነው" : elapsed < 9 ? "ፍጥነት እየቀነሰ ነው" : "አሸናፊ ፖፕ አፕ እየወጣ ነው";
        sub.textContent = `${phase} (${candidates.length} ዕጩ)... ${Math.max(0, Math.ceil(seconds - elapsed))}s`;
      }
      if (elapsed >= seconds) return resolve();
      const delay = elapsed < 6 ? 90 : elapsed < 9 ? 180 : 320;
      setTimeout(tick, delay);
    };
    tick();
  });

  if (display) {
    display.style.background = "";
    display.classList.remove("spinning");
    display.classList.add("won");
    display.textContent = chosen.ticket;
  }
  renderHopperBalls(pool, chosen.ticket, false);
  if (sub) sub.textContent = `አሸናፊ ተረጋግጧል: ${chosen.ticket}`;
  if (status) status.textContent = "● Winner Selected";

  state.winnersByPool[pool.id] = { ...currentWinners, [`tier${tier}`]: chosen };
  if (state.countdownEndsByPool) delete state.countdownEndsByPool[pool.id];
  saveLocal();
  renderWinnersBoard(pool);
  syncCountdownBadge();

  if (fb.saveWinnerLive) await fb.saveWinnerLive(pool.id, tier, chosen).catch(() => {});
  if (soundEnabled && "speechSynthesis" in window) {
    const u = new SpeechSynthesisUtterance(`እንኳን ደስ አለዎት! ${tier}ኛ ሽልማት አሸናፊ ${chosen.ticket}`);
    u.lang = "am-ET";
    speechSynthesis.speak(u);
  }
  openWinnerModal(tier, prizeMap[tier], chosen);
  isDrawing = false;
});

setInterval(syncCountdownBadge, 1000);

applyTheme((() => { try { return localStorage.getItem(THEME_KEY) || "light"; } catch { return "light"; } })());
if (!document.querySelector(".pane.active")) {
  const firstTab = document.querySelector(".tab")?.dataset?.pane || "pane-tickets";
  switchTab(firstTab);
}
applyDeepLinkSelection();
renderAll();
setModePill(fb.hasValidConfig ? "connecting" : "local");

if (fb.watchAuth) {
  fb.watchAuth((user) => {
    state.isAdmin = Boolean(user && user.emailVerified);
    state.adminEmail = state.isAdmin ? (user.email || "") : "";
    renderAll();
  });
}

if (fb.hasValidConfig && fb.subscribeLive) {
  fb.subscribeLive(
    (remote) => {
      if (remote.pools?.length) {
        const cleanRemote = remote.pools.filter(isValidPool);
        const merged = cleanRemote.map((p) =>
          p.id === POOL_10000.id ? { ...POOL_10000, ...p, total: Math.max(15, Number(p.total) || 15) } : p
        );
        if (!merged.some((p) => p.id === POOL_10000.id)) merged.unshift(POOL_10000);
        state.pools = merged;
      }
      if (Object.keys(remote.settings || {}).length) {
        state.settings = { ...state.settings, ...remote.settings };
      }
      if (remote.winners && Object.keys(remote.winners).length) state.winnersByPool = remote.winners;
      if (remote.alerts?.length) state.alerts = remote.alerts;
      if (remote.tickets?.length) {
        const remoteClaims = remote.tickets
          .filter((t) => t.status && t.status !== "Available")
          .map((t) => ({
            id: t.id,
            poolId: t.poolId || "pool-10000",
            ticket: normCode(t.ticket || t.id.split("_").pop()),
            name: t.maskedName || t.name || "ተሳታፊ",
            phone: "",
            method: "Telebirr",
            status: (t.status || "").toLowerCase().includes("verified") ? "verified" : "pending"
          }));
        const map = new Map(SEED_CLAIMS.map((c) => [`${c.poolId}::${c.ticket}`, c]));
        remoteClaims.forEach((c) => map.set(`${c.poolId}::${c.ticket}`, c));
        state.claims = [...map.values()];
      }
      applyDeepLinkSelection();
      saveLocal();
      renderAll();
    },
    (mode, detail) => setModePill(mode, detail)
  );
}
