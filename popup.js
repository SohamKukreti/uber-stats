const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

function showScreen(id) {
  $$(".screen").forEach((s) => s.classList.remove("active"));
  $(`#screen-${id}`).classList.add("active");
}

function formatMoney(amount, currency = "INR") {
  try {
    return new Intl.NumberFormat("en-IN", { style: "currency", currency }).format(amount);
  } catch {
    return `₹${amount.toFixed(2)}`;
  }
}

function formatDate(dateStr) {
  if (!dateStr) return "-";
  const d = parseUberDate(dateStr);
  if (isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function parseUberDate(dateStr) {
  if (!dateStr) return new Date(NaN);
  const standard = new Date(dateStr);
  if (!isNaN(standard.getTime())) return standard;

  const m = dateStr.match(/(\d{1,2})\s+(\w{3,9})\s*[·•]\s*(\d{1,2}):(\d{2})/);
  if (m) {
    const months = { jan:0,feb:1,mar:2,apr:3,may:4,jun:5,jul:6,aug:7,sep:8,oct:9,nov:10,dec:11,
      january:0,february:1,march:2,april:3,june:5,july:6,august:7,september:8,october:9,november:10,december:11 };
    const mo = months[m[2].toLowerCase()];
    if (mo !== undefined) {
      const now = new Date();
      let year = now.getFullYear();
      const d = new Date(year, mo, +m[1], +m[3], +m[4]);
      if (d > now) d.setFullYear(year - 1);
      return d;
    }
  }
  return new Date(NaN);
}

// ── On popup open: check if scan is running or show cached results ──

document.addEventListener("DOMContentLoaded", () => {
  chrome.storage.local.get(["uberTrips", "uberLastScanned", "uberScanStatus", "uberScanTrips"], (data) => {
    if (data.uberScanStatus === "scanning") {
      // A scan is in progress — show loading screen and poll for updates
      showScreen("loading");
      $("#loading-title").textContent = "Scanning your rides...";
      var count = (data.uberScanTrips && data.uberScanTrips.length) || 0;
      $("#trip-count").textContent = `${count} trips scanned`;
      $("#loading-status").textContent = "Scan in progress...";
      $("#progress-bar").style.width = Math.min(5 + count * 2, 90) + "%";
      startPolling();
    } else if (data.uberTrips && data.uberTrips.length > 0) {
      renderResults(data.uberTrips, data.uberLastScanned);
    }
  });
});

var pollInterval = null;
var pollStartTime = null;
var lastTripCount = 0;
var lastProgressTime = null;

function startPolling() {
  if (pollInterval) return;
  pollStartTime = Date.now();
  lastTripCount = 0;
  lastProgressTime = Date.now();

  pollInterval = setInterval(() => {
    chrome.storage.local.get(["uberScanStatus", "uberScanTrips", "uberTrips", "uberLastScanned"], (data) => {
      if (data.uberScanStatus === "scanning") {
        var count = (data.uberScanTrips && data.uberScanTrips.length) || 0;
        $("#trip-count").textContent = `${count} trips scanned`;
        $("#progress-bar").style.width = Math.min(5 + count * 2, 90) + "%";
        $("#loading-status").textContent = `Fetching ride details... ${count} done`;

        // Track progress — if count increased, reset stall timer
        if (count > lastTripCount) {
          lastTripCount = count;
          lastProgressTime = Date.now();
        }

        // If no progress for 45 seconds, assume scan is stuck
        var stallTime = Date.now() - lastProgressTime;
        if (stallTime > 45000 && count > 0) {
          clearInterval(pollInterval);
          pollInterval = null;
          // Show whatever we have so far
          var now = new Date().toISOString();
          chrome.storage.local.set({
            uberScanStatus: "done",
            uberTrips: data.uberScanTrips,
            uberLastScanned: now
          }, () => {
            $("#progress-bar").style.width = "100%";
            $("#loading-status").textContent = "Done (partial results)";
            setTimeout(() => renderResults(data.uberScanTrips, now), 400);
          });
          chrome.storage.local.remove(["uberScanStatus", "uberScanTrips", "uberScanError"]);
          return;
        }

        // Absolute timeout: 3 minutes with no results at all
        if (stallTime > 180000 && count === 0) {
          clearInterval(pollInterval);
          pollInterval = null;
          showError("Scan timed out. Refresh the page and try again.");
          chrome.storage.local.remove(["uberScanStatus", "uberScanTrips", "uberScanError"]);
          return;
        }
      } else if (data.uberScanStatus === "done") {
        clearInterval(pollInterval);
        pollInterval = null;
        if (data.uberTrips && data.uberTrips.length > 0) {
          $("#progress-bar").style.width = "100%";
          $("#loading-status").textContent = "Done!";
          setTimeout(() => renderResults(data.uberTrips, data.uberLastScanned), 400);
        } else {
          showError("No trips found.");
        }
        chrome.storage.local.remove(["uberScanStatus", "uberScanTrips", "uberScanError"]);
      } else if (data.uberScanStatus === "error") {
        clearInterval(pollInterval);
        pollInterval = null;
        showError("Scan failed. Try refreshing the page.");
        chrome.storage.local.remove(["uberScanStatus", "uberScanTrips", "uberScanError"]);
      }
    });
  }, 1000);
}

// ── Listen for progress from content script ───────────────────

chrome.runtime.onMessage.addListener((message) => {
  if (message.action === "progress") {
    $("#loading-title").textContent = "Scanning your rides...";
    $("#trip-count").textContent = `${message.count} trips scanned`;
    const bar = $("#progress-bar");
    const w = parseInt(bar.style.width) || 5;
    bar.style.width = Math.min(w + 2, 90) + "%";
    $("#loading-status").textContent = `Fetching ride details... ${message.count} done`;
  }
  if (message.action === "status") {
    $("#loading-status").textContent = message.text;
  }
});

// ── Buttons ───────────────────────────────────────────────────

$("#btn-quick").addEventListener("click", () => startScan("quick"));
$("#btn-deep").addEventListener("click", () => startScan("deep"));
$("#btn-rescan").addEventListener("click", () => startScan("deep"));
$("#btn-dashboard").addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("views.html") });
});
$("#btn-clear").addEventListener("click", () => {
  chrome.storage.local.remove(["uberTrips", "uberLastScanned"], () => showScreen("landing"));
});

$("#btn-stop").addEventListener("click", async () => {
  // Signal cancellation via storage — reliable even if content script is mid-navigation
  chrome.storage.local.set({ uberScanCancelled: true });

  // Stop polling
  if (pollInterval) {
    clearInterval(pollInterval);
    pollInterval = null;
  }

  // Show partial results if any, otherwise go back to landing
  chrome.storage.local.get(["uberScanTrips", "uberTrips"], (data) => {
    var trips = (data.uberScanTrips && data.uberScanTrips.length > 0) ? data.uberScanTrips : data.uberTrips;
    if (trips && trips.length > 0) {
      var now = new Date().toISOString();
      chrome.storage.local.set({
        uberScanStatus: "done",
        uberTrips: trips,
        uberLastScanned: now
      }, () => {
        $("#progress-bar").style.width = "100%";
        $("#loading-status").textContent = "Scan stopped";
        setTimeout(() => renderResults(trips, now), 400);
      });
    } else {
      showScreen("landing");
    }
    chrome.storage.local.remove(["uberScanStatus", "uberScanTrips", "uberScanError"]);
  });
});

// ── Scan logic ────────────────────────────────────────────────

async function startScan(mode = "deep") {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab.url || !(tab.url.includes("riders.uber.com") || tab.url.includes("help.uber.com"))) {
    if ($("#error-msg")) $("#error-msg").textContent = "Please navigate to riders.uber.com or help.uber.com first.";
    return;
  }

  showScreen("loading");
  $("#trip-count").textContent = "0 trips found";
  $("#loading-title").textContent = mode === "quick" ? "Quick scan..." : "Deep scanning your rides...";
  $("#loading-status").textContent = "Starting scan...";
  $("#progress-bar").style.width = "5%";

  try {
    // Programmatically inject the content script to guarantee it's running
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ["content.js"]
      });
    } catch (injectErr) {
      console.error("Script injection failed:", injectErr);
    }
    await new Promise(r => setTimeout(r, 300));

    // Fire-and-forget: send the message, don't depend on the response
    // The content script saves results to storage; we poll for updates
    try {
      await chrome.tabs.sendMessage(tab.id, { action: "fetchTrips", mode: mode }).catch(() => {});
    } catch (e) {
      // Ignore — content script may not be ready yet, polling will pick up results
    }

    // Start polling storage for incremental results
    startPolling();
  } catch (err) {
    console.error("Scan error:", err);
    showError("Could not connect. Refresh the page and try again.");
  }
}

function showError(msg) {
  showScreen("landing");
  if ($("#error-msg")) $("#error-msg").textContent = msg;
}

async function mergeTrips(newTrips) {
  return new Promise((resolve) => {
    chrome.storage.local.get(["uberTrips"], (data) => {
      const existing = data.uberTrips || [];
      const keys = new Set(existing.map(t => `${t.date}|${t.amount}|${t.destination}`));
      for (const trip of newTrips) {
        const key = `${trip.date}|${trip.amount}|${trip.destination}`;
        if (!keys.has(key)) { existing.push(trip); keys.add(key); }
      }
      // Also update existing trips with new detail data
      const existingMap = new Map();
      for (const t of existing) existingMap.set(`${t.date}|${t.amount}|${t.destination}`, t);
      for (const t of newTrips) {
        const key = `${t.date}|${t.amount}|${t.destination}`;
        const ex = existingMap.get(key);
        if (ex) {
          if (t.pickup && !ex.pickup) ex.pickup = t.pickup;
          if (t.dropoff && !ex.dropoff) ex.dropoff = t.dropoff;
          if (t.distance && !ex.distance) ex.distance = t.distance;
          if (t.duration && !ex.duration) ex.duration = t.duration;
          if (t.rideType && !ex.rideType) ex.rideType = t.rideType;
        }
      }
      resolve(existing);
    });
  });
}

// ── Render results ────────────────────────────────────────────

function renderResults(trips, lastScanned) {
  trips.sort((a, b) => parseUberDate(b.date) - parseUberDate(a.date));
  const currency = trips[0]?.currency || "INR";

  // Only count non-cancelled paid trips for spending stats
  const paidTrips = trips.filter(t => t.status !== "CANCELLED" || t.amount > 0);
  const totalAmount = paidTrips.reduce((s, t) => s + (t.amount || 0), 0);
  const avgAmount = paidTrips.length > 0 ? totalAmount / paidTrips.length : 0;
  const maxTrip = paidTrips.reduce((max, t) => (t.amount || 0) > (max.amount || 0) ? t : max, paidTrips[0] || {});

  const sorted = [...trips].filter(t => t.date).sort((a, b) => parseUberDate(a.date) - parseUberDate(b.date));
  const firstTrip = sorted[0];
  const lastTrip = sorted[sorted.length - 1];

  if (lastScanned) {
    const d = new Date(lastScanned);
    $("#last-scanned").textContent = `Last scanned: ${d.toLocaleDateString("en-US", {
      month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit"
    })}`;
  }

  $("#total-amount").textContent = formatMoney(totalAmount, currency);
  $("#total-trips").textContent = `${trips.length} ride${trips.length !== 1 ? "s" : ""}`;
  $("#avg-ride").textContent = formatMoney(avgAmount, currency);
  $("#max-ride").textContent = formatMoney(maxTrip?.amount || 0, currency);
  $("#first-ride").textContent = formatDate(firstTrip?.date);
  $("#last-ride").textContent = formatDate(lastTrip?.date);

  // Total distance
  let totalKm = 0;
  trips.forEach(t => {
    if (!t.distance) return;
    const km = t.distance.match(/([\d.]+)\s*(km|kilometers)/i);
    const mi = t.distance.match(/([\d.]+)\s*(mi|miles)/i);
    if (km) totalKm += parseFloat(km[1]);
    else if (mi) totalKm += parseFloat(mi[1]) * 1.60934;
  });
  $("#total-distance").textContent = totalKm > 0 ? `${totalKm.toFixed(1)} km` : "-";

  // Total time
  let totalMin = 0;
  trips.forEach(t => {
    if (!t.duration) return;
    const hrs = t.duration.match(/(\d+)\s*(?:hr|hrs|hour|hours)/i);
    const mins = t.duration.match(/(\d+)\s*(?:min|mins|minutes?)/i);
    if (hrs) totalMin += parseInt(hrs[1]) * 60;
    if (mins) totalMin += parseInt(mins[1]);
  });
  if (totalMin > 0) {
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    $("#total-time").textContent = h > 0 ? `${h}h ${m}m` : `${m} min`;
  } else {
    $("#total-time").textContent = "-";
  }

  // ── Top Destinations (by visit count) ─────────────────────
  const destCounts = {};
  const destSpending = {};
  trips.forEach(t => {
    const dest = t.destination || t.dropoff || "";
    if (!dest) return;
    destCounts[dest] = (destCounts[dest] || 0) + 1;
    destSpending[dest] = (destSpending[dest] || 0) + (t.amount || 0);
  });

  const topDests = Object.entries(destCounts).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const destContainer = $("#top-destinations");
  destContainer.innerHTML = "";
  topDests.forEach(([dest, count]) => {
    const row = document.createElement("div");
    row.className = "breakdown-row";
    row.innerHTML = `
      <div class="dest-info">
        <div class="breakdown-year">${dest}</div>
        <div class="breakdown-trips">${formatMoney(destSpending[dest] || 0, currency)} spent</div>
      </div>
      <div class="dest-count">${count} trip${count !== 1 ? "s" : ""}</div>
    `;
    destContainer.appendChild(row);
  });

  // ── Most Spent on Destinations ────────────────────────────
  const topSpentDests = Object.entries(destSpending).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const spentContainer = $("#top-spent-destinations");
  spentContainer.innerHTML = "";
  topSpentDests.forEach(([dest, total]) => {
    const count = destCounts[dest] || 0;
    const row = document.createElement("div");
    row.className = "breakdown-row";
    row.innerHTML = `
      <div class="dest-info">
        <div class="breakdown-year">${dest}</div>
        <div class="breakdown-trips">${count} trip${count !== 1 ? "s" : ""} · avg ${formatMoney(count > 0 ? total / count : 0, currency)}</div>
      </div>
      <div class="breakdown-details">
        <div class="breakdown-amount">${formatMoney(total, currency)}</div>
      </div>
    `;
    spentContainer.appendChild(row);
  });

  // ── Most Common Routes (pickup → dropoff) ─────────────────
  const routeCounts = {};
  const routeSpending = {};
  trips.forEach(t => {
    const from = t.pickup || "";
    const to = t.dropoff || t.destination || "";
    if (!from || !to) return;
    const route = `${from} → ${to}`;
    routeCounts[route] = (routeCounts[route] || 0) + 1;
    routeSpending[route] = (routeSpending[route] || 0) + (t.amount || 0);
  });

  const routeEntries = Object.entries(routeCounts).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const routesSection = $("#routes-section");
  const routesContainer = $("#top-routes");

  if (routeEntries.length > 0) {
    routesSection.style.display = "block";
    routesContainer.innerHTML = "";
    routeEntries.forEach(([route, count]) => {
      const row = document.createElement("div");
      row.className = "breakdown-row route-row";
      row.innerHTML = `
        <div class="dest-info">
          <div class="route-text">${route}</div>
          <div class="breakdown-trips">${formatMoney(routeSpending[route] || 0, currency)} spent</div>
        </div>
        <div class="dest-count">${count}x</div>
      `;
      routesContainer.appendChild(row);
    });
  } else {
    routesSection.style.display = "none";
  }

  // ── Yearly Breakdown ──────────────────────────────────────
  const yearlyData = {};
  trips.forEach(t => {
    if (!t.date) return;
    const year = parseUberDate(t.date).getFullYear();
    if (isNaN(year)) return;
    if (!yearlyData[year]) yearlyData[year] = { total: 0, count: 0 };
    yearlyData[year].total += t.amount || 0;
    yearlyData[year].count++;
  });

  const yearlyContainer = $("#yearly-breakdown");
  yearlyContainer.innerHTML = "";
  Object.keys(yearlyData).sort((a, b) => b - a).forEach(year => {
    const row = document.createElement("div");
    row.className = "breakdown-row";
    row.innerHTML = `
      <span class="breakdown-year">${year}</span>
      <div class="breakdown-details">
        <div class="breakdown-amount">${formatMoney(yearlyData[year].total, currency)}</div>
        <div class="breakdown-trips">${yearlyData[year].count} rides</div>
      </div>
    `;
    yearlyContainer.appendChild(row);
  });

  // ── Monthly Chart ─────────────────────────────────────────
  const monthlyData = {};
  trips.forEach(t => {
    if (!t.date) return;
    const d = parseUberDate(t.date);
    if (isNaN(d.getTime())) return;
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    monthlyData[key] = (monthlyData[key] || 0) + (t.amount || 0);
  });

  const sortedMonths = Object.keys(monthlyData).sort();
  const displayMonths = sortedMonths.slice(-12);
  const maxMonthly = Math.max(...displayMonths.map(m => monthlyData[m]), 1);

  const chartContainer = $("#monthly-chart");
  chartContainer.innerHTML = "";
  const barsDiv = document.createElement("div");
  barsDiv.className = "chart-bars";
  const monthNames = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

  displayMonths.forEach(month => {
    const value = monthlyData[month];
    const height = Math.max((value / maxMonthly) * 100, 2);
    const [y, m] = month.split("-");
    const group = document.createElement("div");
    group.className = "chart-bar-group";
    group.innerHTML = `
      <div class="chart-bar" style="height:${height}px" data-tooltip="${formatMoney(value, currency)}"></div>
      <span class="chart-bar-label">${monthNames[+m - 1]} '${y.slice(2)}</span>
    `;
    barsDiv.appendChild(group);
  });
  chartContainer.appendChild(barsDiv);

  // ── Top 10 Most Expensive Rides ───────────────────────────
  const topTrips = [...paidTrips].sort((a, b) => (b.amount || 0) - (a.amount || 0)).slice(0, 10);
  const tripsContainer = $("#top-trips");
  tripsContainer.innerHTML = "";

  topTrips.forEach(trip => {
    const row = document.createElement("div");
    row.className = "trip-row";
    const route = trip.pickup && (trip.dropoff || trip.destination)
      ? `${trip.pickup} → ${trip.dropoff || trip.destination}`
      : trip.destination || trip.pickup || trip.rideType || "";
    row.innerHTML = `
      <div class="trip-info">
        <div class="trip-date">${formatDate(trip.date)}</div>
        ${route ? `<div class="trip-route">${route}</div>` : ""}
      </div>
      <div class="trip-amount">${formatMoney(trip.amount || 0, currency)}</div>
    `;
    tripsContainer.appendChild(row);
  });

  showScreen("results");
}
