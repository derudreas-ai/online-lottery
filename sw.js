// Helper: delete an array of ticket IDs fast in batches (max 450 per batch)
async function deleteTicketsInBatches(items) {
  if (!isFirebaseConnected || !db) return;
  for (let i = 0; i < items.length; i += 200) {
    const chunk = items.slice(i, i + 200);
    const batch = writeBatch(db);
    chunk.forEach(item => {
      batch.delete(doc(db, "tickets", item.id));
      batch.delete(doc(db, "ticket_payments", item.id));
    });
    await batch.commit();
  }
}

document.getElementById("generateTicketsForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!isAdmin()) return alert("Admin access required.");
  const poolId = document.getElementById("genPool").value || state.pools[0]?.id;
  const prefix = (document.getElementById("genPrefix").value || "TKT-").trim();
  const startNum = Math.max(1, Number(document.getElementById("genStart").value || 1));
  const count = Math.min(500, Math.max(1, Number(document.getElementById("genCount").value || 20)));
  const msgEl = document.getElementById("participantMsg");

  const existing = new Set(state.participants.map(p => String(p.ticket).toLowerCase()));
  const newRecords = [];

  for (let i = 0; i < count; i++) {
    const num = startNum + i;
    const ticketCode = `${prefix}${String(num).padStart(3, "0")}`;
    if (existing.has(ticketCode.toLowerCase())) continue;
    const docId = `tkt_${poolId}_${num}_${cryptoRandomInt(9999)}`;
    newRecords.push({
      id: docId, seq: num, ticket: ticketCode,
      name: "", country: "", poolId,
      status: "Available", paymentStatus: "", claimedAtMs: null
    });
    existing.add(ticketCode.toLowerCase());
  }

  if (!newRecords.length) {
    msgEl.style.color = "var(--bad)";
    msgEl.textContent = "All those ticket numbers already exist! Use a higher Start Number or Clear first.";
    return;
  }

  msgEl.style.color = "var(--info)";
  msgEl.textContent = `Saving ${newRecords.length} ticket(s) to Firebase...`;

  try {
    if (isFirebaseConnected && db) {
      for (let i = 0; i < newRecords.length; i += 400) {
        const batch = writeBatch(db);
        newRecords.slice(i, i + 400).forEach(rec => {
          batch.set(doc(db, "tickets", rec.id), rec);
        });
        await batch.commit();
      }
    }
    state.participants.push(...newRecords);
    state.participants.sort((a, b) => Number(a.seq ?? 0) - Number(b.seq ?? 0));
    saveState();
    msgEl.style.color = "var(--ok)";
    msgEl.textContent = `Successfully generated ${newRecords.length} ticket(s) in Cloud! Customers can see them now.`;
    renderAll();
  } catch (err) {
    console.error("Generate tickets error:", err);
    msgEl.style.color = "var(--bad)";
    msgEl.textContent = `FAILED to save to Firebase (${err.code || "error"}): ${err.message}. Check your Admin role in users/{uid} and Firestore Rules!`;
  }
});

// Clear Selected Pool ONLY (fast batch)
document.getElementById("clearPoolTicketsBtn").addEventListener("click", async () => {
  if (!isAdmin()) return alert("Admin access required.");
  const poolId = document.getElementById("genPool").value;
  const toRemove = state.participants.filter(p => p.poolId === poolId);
  if (!toRemove.length) return alert("No tickets in this pool to clear.");
  if (!confirm(`Delete ALL ${toRemove.length} ticket(s) in this pool?`)) return;

  const msgEl = document.getElementById("participantMsg");
  msgEl.style.color = "var(--info)";
  msgEl.textContent = `Clearing ${toRemove.length} ticket(s)...`;

  try {
    await deleteTicketsInBatches(toRemove);
    state.participants = state.participants.filter(p => p.poolId !== poolId);
    saveState();
    msgEl.style.color = "var(--ok)";
    msgEl.textContent = `Cleared ${toRemove.length} ticket(s) from the selected pool.`;
    renderAll();
  } catch (err) {
    msgEl.style.color = "var(--bad)";
    msgEl.textContent = `Clear failed (${err.code || "error"}): ${err.message}`;
  }
});

// Clear ALL Tickets across EVERY pool (fast batch)
document.getElementById("clearAllTicketsBtn").addEventListener("click", async () => {
  if (!isAdmin()) return alert("Admin access required.");
  const toRemove = [...state.participants];
  if (!toRemove.length) return alert("No tickets to clear.");
  if (!confirm(`WARNING: Delete ALL ${toRemove.length} tickets across EVERY prize pool?`)) return;

  const msgEl = document.getElementById("participantMsg");
  msgEl.style.color = "var(--info)";
  msgEl.textContent = `Clearing ALL ${toRemove.length} tickets from Firebase...`;

  try {
    await deleteTicketsInBatches(toRemove);
    state.participants = [];
    saveState();
    msgEl.style.color = "var(--ok)";
    msgEl.textContent = `Cleared ALL ${toRemove.length} tickets successfully!`;
    renderAll();
  } catch (err) {
    msgEl.style.color = "var(--bad)";
    msgEl.textContent = `Clear ALL failed (${err.code || "error"}): ${err.message}`;
  }
});
