// Content script running on riders.uber.com and help.uber.com
// Strategy: DOM scraping using data-testid attributes (help.uber.com)
// and text-based parsing (riders.uber.com), with click-into-detail fallback.

// Guard against being injected multiple times (manifest + programmatic)
if (!window.__uberSpendingTrackerLoaded) {
  window.__uberSpendingTrackerLoaded = true;

  window.__uberScanCancelled = false;

  // Watch storage for cancellation signal (more reliable than message passing
  // since the content script may be mid-navigation when cancel is requested)
  chrome.storage.onChanged.addListener(function(changes) {
    if (changes.uberScanCancelled && changes.uberScanCancelled.newValue === true) {
      window.__uberScanCancelled = true;
    }
  });

  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === "fetchTrips") {
      window.__uberScanCancelled = false;
      chrome.storage.local.remove("uberScanCancelled");
      fetchAllTrips(sendResponse, request.mode || "deep");
      return true;
    }
  });
}

// ══════════════════════════════════════════════════════════════
// MAIN ORCHESTRATION
// ══════════════════════════════════════════════════════════════
async function fetchAllTrips(sendResponse, mode) {
  try {
    // Mark scan as in-progress so popup can recover if closed/reopened
    safeStorageSet({ uberScanStatus: "scanning", uberScanTrips: [] });

    await waitForDomReady();
    await sleep(1000);

    var isHelpPage = location.hostname.includes("help.uber.com");

    // If on help.uber.com single-trip view, navigate to trip list
    if (isHelpPage) {
      await navigateToTripList();
      await sleep(1500);
    }

    await waitForListPage();
    await sleep(500);

    var allTrips = [];
    var emptyPageStreak = 0; // Track consecutive pages with no new trips

    // Scrape trips page by page
    var pageNum = 0;
    while (pageNum < 500) {
      if (window.__uberScanCancelled) break;
      await waitForListPage();

      // Scrape trips — use text-based parsing for quick mode (more reliable),
      // card-based for deep mode (need card elements to click into)
      var pageTrips = [];

      if (mode === "quick") {
        // Text-based scraping: parse all visible trips from page text
        var allVisible = scrapeTripsFromPageText();
        for (var i = 0; i < allVisible.length; i++) {
          var trip = allVisible[i];
          if (!(trip.amount || trip.destination || trip.date)) continue;
          var isDupe = allTrips.some(function(t) {
            if (t.date !== trip.date || t.amount !== trip.amount) return false;
            if (trip.destination && t.destination && t.destination === trip.destination) return true;
            if (!trip.destination && !t.destination) return true;
            return false;
          });
          if (!isDupe) pageTrips.push(trip);
        }
      } else {
        // Card-based scraping for deep mode
        var cards = findTripCards();
        if (cards.length === 0 && allTrips.length === 0) break;
        if (cards.length === 0) break;

        for (var i = 0; i < cards.length; i++) {
          var trip = scrapeTripCard(cards[i]);
          if (trip && (trip.amount || trip.pickup || trip.date)) {
            var isDupe = allTrips.some(function(t) {
              if (t.date !== trip.date || t.amount !== trip.amount) return false;
              if (trip.destination && t.destination && t.destination === trip.destination) return true;
              if (trip.pickup && t.pickup && t.pickup === trip.pickup) return true;
              if (!trip.destination && !t.destination && !trip.pickup && !t.pickup) return true;
              return false;
            });
            if (!isDupe) pageTrips.push(trip);
          }
        }
      }

      // Track if we got new trips from this page
      if (pageTrips.length === 0) {
        emptyPageStreak++;
        if (emptyPageStreak >= 3) break; // No new data after 3 consecutive loads
      } else {
        emptyPageStreak = 0;
      }

      sendProgress(allTrips.length + pageTrips.length, "scanning");

      // Enrich this page's trips with details by clicking into each card (deep mode only)
      var needsDetails = pageTrips.some(function(t) { return !t.pickup && !t.dropoff; });
      if (mode === "deep" && needsDetails && !isHelpPage) {
        // Click into each card on THIS page to get details
        for (var i = 0; i < pageTrips.length; i++) {
          if (pageTrips[i].pickup || pageTrips[i].dropoff) continue;
          // Skip cancelled/zero-fare rides — no useful details to fetch
          if (pageTrips[i].status === "CANCELLED" || pageTrips[i].amount <= 0) continue;

          await waitForListPage();
          await sleep(300);

          // Re-find cards on current page (DOM may have changed after goBack)
          var currentCards = findTripCards();
          if (i >= currentCards.length) break;

          var card = currentCards[i];
          card.scrollIntoView({ behavior: "instant", block: "center" });
          await sleep(200);

          var clicked = await clickTripCard(card);
          if (clicked) {
            // Wait for the FULL detail page to load (not just header)
            await waitForDetailContent();
            var details = scrapeDetailPage();

            if (details.pickup) pageTrips[i].pickup = details.pickup;
            if (details.dropoff) pageTrips[i].dropoff = details.dropoff;
            if (details.distance) pageTrips[i].distance = details.distance;
            if (details.duration) pageTrips[i].duration = details.duration;
            if (details.rideType) pageTrips[i].rideType = details.rideType;
            if (!pageTrips[i].destination && details.dropoff) pageTrips[i].destination = details.dropoff;

            await goBack();
            await waitForListPage();
            await sleep(500);
          }
          sendProgress(allTrips.length + pageTrips.length,
            "fetching details (" + (i + 1) + "/" + pageTrips.length + ")");
          if (window.__uberScanCancelled) break;
        }
      }

      // Add this page's trips to the total and save incrementally
      allTrips = allTrips.concat(pageTrips);
      safeStorageSet({ uberScanTrips: allTrips });
      sendProgress(allTrips.length, "scanning");

      pageNum++;

      // Scroll to bottom to ensure "More" button is rendered in the DOM
      window.scrollTo(0, document.body.scrollHeight);
      await sleep(1000);

      // Now look for the "More" button
      var moreBtn = findMoreButton();
      if (!moreBtn) {
        // Try scrolling again and waiting longer
        window.scrollTo(0, document.body.scrollHeight);
        await sleep(2000);
        moreBtn = findMoreButton();
      }
      if (!moreBtn) break;

      // Snapshot page BEFORE clicking More (to detect when content changes)
      var snapshotBeforeMore = getPageSnapshot();
      moreBtn.scrollIntoView({ behavior: "instant", block: "end" });
      await sleep(500);
      moreBtn.click();
      sendStatus("Loading more trips...");

      // Wait for page content to change (handles both append and replace pagination)
      var loaded = await waitForMoreContent(snapshotBeforeMore);

      if (!loaded) {
        // Retry: re-find and click once more
        moreBtn = findMoreButton();
        if (moreBtn) {
          var retrySnapshot = getPageSnapshot();
          moreBtn.scrollIntoView({ behavior: "instant", block: "end" });
          await sleep(500);
          moreBtn.click();
          loaded = await waitForMoreContent(retrySnapshot);
        }
        if (!loaded) break;
      }

      // Give the page time to fully render new cards and the next "More" button
      await sleep(1500);
    }

    // If cancelled, save what we have and stop
    if (window.__uberScanCancelled) {
      var now = new Date().toISOString();
      if (allTrips.length > 0) {
        try {
          var data = await safeStorageGet(["uberTrips"]);
          var merged = mergeStoredTrips(data.uberTrips || [], allTrips);
          safeStorageSet({ uberScanStatus: "done", uberScanTrips: merged, uberTrips: merged, uberLastScanned: now });
        } catch (e) {
          safeStorageSet({ uberScanStatus: "done", uberScanTrips: allTrips, uberTrips: allTrips, uberLastScanned: now });
        }
      } else {
        safeStorageSet({ uberScanStatus: "done", uberScanTrips: [] });
      }
      try { sendResponse({ cancelled: true, trips: allTrips }); } catch (e) {}
      return;
    }

    // Save final results — merge with any previously stored trips
    var now = new Date().toISOString();
    if (allTrips.length > 0) {
      try {
        var data = await safeStorageGet(["uberTrips"]);
        var merged = mergeStoredTrips(data.uberTrips || [], allTrips);
        safeStorageSet({
          uberScanStatus: "done",
          uberScanTrips: merged,
          uberTrips: merged,
          uberLastScanned: now
        });
      } catch (e) {
        safeStorageSet({ uberScanStatus: "done", uberScanTrips: allTrips, uberTrips: allTrips, uberLastScanned: now });
      }
      try { sendResponse({ trips: allTrips }); } catch (e) {}
    } else {
      safeStorageSet({ uberScanStatus: "done", uberScanTrips: [] });
      try { sendResponse({ error: "no_trips" }); } catch (e) {}
    }
  } catch (error) {
    safeStorageSet({ uberScanStatus: "error", uberScanError: (error && error.message) || "unknown" });
    try { sendResponse({ error: error.message }); } catch (e) {}
  }
}

// ══════════════════════════════════════════════════════════════
// HELP.UBER.COM — Navigate to trip list
// ══════════════════════════════════════════════════════════════
async function navigateToTripList() {
  sendStatus("Navigating to trip list...");

  var viewAllBtn = document.querySelector('button[data-tracking-name="view-all-button"]');
  if (!viewAllBtn) {
    var buttons = document.querySelectorAll("button");
    for (var i = 0; i < buttons.length; i++) {
      if (buttons[i].textContent.trim().toLowerCase().startsWith("view all")) {
        viewAllBtn = buttons[i];
        break;
      }
    }
  }

  if (viewAllBtn) {
    viewAllBtn.click();
    await sleep(2000);
    for (var i = 0; i < 30; i++) {
      var cards = document.querySelectorAll('section[data-baseweb="card"]');
      if (cards.length > 1) return;
      await sleep(500);
    }
  }
}

// ══════════════════════════════════════════════════════════════
// TEXT-BASED TRIP SCRAPING (quick mode — no DOM card detection needed)
// ══════════════════════════════════════════════════════════════
function scrapeTripsFromPageText() {
  var text = document.body ? document.body.innerText : "";
  var lines = text.split("\n").map(function(l) { return l.trim(); }).filter(Boolean);
  var trips = [];

  for (var i = 0; i < lines.length; i++) {
    // Look for date lines matching "DD Mon · HH:MM" pattern
    var dateMatch = lines[i].match(/(\d{1,2}\s+\w{3,9}\s*[·•]\s*\d{1,2}:\d{2})/);
    if (!dateMatch) continue;

    // The fare should be on the next line (or next couple lines)
    var fare = null;
    var fareLineIdx = -1;
    var status = "COMPLETED";
    for (var j = i + 1; j < Math.min(i + 3, lines.length); j++) {
      var fareMatch = lines[j].match(/[₹$€£]\s*[\d,]+\.\d{2}/);
      if (fareMatch) {
        fare = fareMatch[0];
        fareLineIdx = j;
        if (/cancelled|canceled/i.test(lines[j])) status = "CANCELLED";
        break;
      }
    }
    if (!fare) continue;

    // Destination is the line BEFORE the date
    var destination = "";
    if (i > 0) {
      var prev = lines[i - 1];
      // Skip lines that are clearly not destinations
      if (!/[₹$€£]/.test(prev) &&
          !/^\d{1,2}\s+\w{3,9}\s*[·•]/.test(prev) &&
          !/^(Help|More|Past|Activity|Trip|Parcel|Upcoming|Tax|Personal|All trips|Reserve|Uber)/i.test(prev) &&
          prev.length >= 2 && prev.length <= 120) {
        destination = prev;
      }
    }

    // Detect currency
    var currency = "INR";
    if (fare.includes("$")) currency = "USD";
    else if (fare.includes("€")) currency = "EUR";
    else if (fare.includes("£")) currency = "GBP";

    trips.push({
      date: dateMatch[0],
      amount: parseFare(fare),
      currency: currency,
      status: status,
      destination: destination,
      pickup: "",
      dropoff: "",
      distance: "",
      duration: "",
      rideType: ""
    });
  }

  return trips;
}

async function waitForMoreContent(prevSnapshot) {
  for (var w = 0; w < 60; w++) {
    if (window.__uberScanCancelled) return false;
    await sleep(300);
    var currentSnapshot = getPageSnapshot();
    // Detect ANY content change — handles both append (fare count increases)
    // and replace (Uber's cursor-based pagination replaces page content)
    if (currentSnapshot !== prevSnapshot) {
      // Wait a bit more for the page to fully render
      await sleep(500);
      return true;
    }
  }
  return false;
}

// ══════════════════════════════════════════════════════════════
// FIND TRIP CARDS — works on both help.uber.com and riders.uber.com
// ══════════════════════════════════════════════════════════════
function findTripCards() {
  // Try help.uber.com structured cards first
  var cards = document.querySelectorAll('section[data-baseweb="card"]');
  if (cards.length > 0) {
    var tripCards = [];
    for (var i = 0; i < cards.length; i++) {
      if (/[₹$€£]\s*[\d,]+\.\d{2}/.test(cards[i].innerText)) {
        tripCards.push(cards[i]);
      }
    }
    if (tripCards.length > 0) return tripCards;
  }

  // Fallback: riders.uber.com fare-based card detection
  return getTripCardsByFare();
}

// ══════════════════════════════════════════════════════════════
// SCRAPE A SINGLE TRIP CARD
// ══════════════════════════════════════════════════════════════
function scrapeTripCard(card) {
  var trip = {
    date: "", amount: 0, currency: "INR", status: "COMPLETED",
    destination: "", pickup: "", dropoff: "", distance: "", duration: "", rideType: ""
  };

  var text = card.innerText;

  // ── Pickup & Dropoff via data-testid (help.uber.com) ──────
  var pickupEl = card.querySelector('[data-testid="pickup-address"]');
  if (pickupEl) trip.pickup = pickupEl.textContent.trim();

  var dropoffEl = card.querySelector('[data-testid="dropoff-address"]');
  if (dropoffEl) {
    trip.dropoff = dropoffEl.textContent.trim();
    trip.destination = trip.dropoff;
  }

  // ── Fare ──────────────────────────────────────────────────
  var fareEl = card.querySelector('[data-baseweb="typo-monodisplayxsmall"]');
  if (fareEl) {
    trip.amount = parseFare(fareEl.textContent.trim());
  } else {
    var fareMatch = text.match(/[₹$€£]\s*[\d,]+\.\d{2}/);
    if (fareMatch) trip.amount = parseFare(fareMatch[0]);
  }

  // ── Currency ──────────────────────────────────────────────
  var fareText = fareEl ? fareEl.textContent : (text.match(/[₹$€£]\s*[\d,]+\.\d{2}/) || [""])[0];
  if (fareText.includes("₹")) trip.currency = "INR";
  else if (fareText.includes("$")) trip.currency = "USD";
  else if (fareText.includes("€")) trip.currency = "EUR";
  else if (fareText.includes("£")) trip.currency = "GBP";

  // ── Date ──────────────────────────────────────────────────
  var dateMatch = text.match(/(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+\w{3,9}\s+\d{1,2}\s+\d{4}/) ||
                  text.match(/(\d{1,2}\s+\w{3,9}\s*[·•]\s*\d{1,2}:\d{2})/) ||
                  text.match(/(\w{3,9}\s+\d{1,2},?\s*\d{4})/) ||
                  text.match(/(\d{1,2}\/\d{1,2}\/\d{2,4})/);
  if (dateMatch) trip.date = dateMatch[0];

  // ── Ride type ─────────────────────────────────────────────
  var lines = text.split("\n").map(function(l) { return l.trim(); }).filter(Boolean);
  for (var i = 0; i < lines.length; i++) {
    var rt = lines[i].match(/\b(UberGo|Uber\s?Go|Premier|UberXL|Uber\s?XL|Uber\s?Auto|Auto|Uber\s?Pool|Pool|Uber\s?Moto|Moto|UberX|Comfort|Green|Uber\s?Intercity|Uber\s?Rentals?|Uber\s?Reserve)\b/i);
    if (rt) { trip.rideType = rt[0]; break; }
  }

  // ── Destination (fallback if no data-testid) ──────────────
  if (!trip.destination) {
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (/[₹$€£]/.test(line)) continue;
      if (/^\d{1,2}\s+\w{3,9}\s*[·•]/.test(line)) continue;
      if (/^(Help|Details|More|Trip|Parcel|Upcoming|Past|Tax|Reserve|Cancel|You have|View|Auto|Moto|Premier|UberGo|Comfort|Mon |Tue |Wed |Thu |Fri |Sat |Sun )/i.test(line)) continue;
      if (line.length < 2 || line.length > 100) continue;
      trip.destination = line;
      break;
    }
  }

  // ── Status ────────────────────────────────────────────────
  if (/cancelled|canceled/i.test(text)) trip.status = "CANCELLED";

  // ── Distance ──────────────────────────────────────────────
  var distMatch = text.match(/([\d.]+)\s*(km|mi|miles|kilometers|kilometres)/i);
  if (distMatch) trip.distance = distMatch[0];

  // ── Duration ──────────────────────────────────────────────
  var durMatch = text.match(/(\d+\s*(?:hr|hrs|hour|hours?)\s*)?(\d+\s*(?:min|mins|minutes?))/i);
  if (durMatch && durMatch[0].trim()) trip.duration = durMatch[0].trim();

  return trip;
}

// ══════════════════════════════════════════════════════════════
// DETAIL PAGE SCRAPING
// ══════════════════════════════════════════════════════════════
function scrapeDetailPage() {
  var details = { pickup: "", dropoff: "", distance: "", duration: "", rideType: "" };

  // Structured data-testid attributes (help.uber.com)
  var pickupEl = document.querySelector('[data-testid="pickup-address"]');
  if (pickupEl) details.pickup = pickupEl.textContent.trim();

  var dropoffEl = document.querySelector('[data-testid="dropoff-address"]');
  if (dropoffEl) details.dropoff = dropoffEl.textContent.trim();

  // riders.uber.com: progress-steps component with Circle (pickup) / Square (dropoff) SVG icons
  if (!details.pickup || !details.dropoff) {
    var steps = document.querySelectorAll('ol[data-baseweb="progress-steps"] > li');
    for (var s = 0; s < steps.length; s++) {
      var li = steps[s];
      var svgTitle = li.querySelector("svg title");
      var iconType = svgTitle ? svgTitle.textContent.trim().toLowerCase() : "";

      // Find the address text — longest text node in the li, excluding short time strings
      var divs = li.querySelectorAll("div");
      var addressText = "";
      for (var d = 0; d < divs.length; d++) {
        var t = divs[d].textContent.trim();
        // Skip very short text (times like "15:20") and containers that include them
        if (t.length > addressText.length && t.length > 5 && !/^\d{1,2}:\d{2}$/.test(t)) {
          // Make sure this div doesn't contain the SVG (icon container)
          if (!divs[d].querySelector("svg")) {
            addressText = t;
          }
        }
      }
      // Remove trailing time (e.g., "...India15:20" or "...India 15:20")
      addressText = addressText.replace(/\s*\d{1,2}:\d{2}\s*$/, "").trim();

      if (iconType === "circle" && !details.pickup && addressText) {
        details.pickup = addressText;
      } else if (iconType === "square" && !details.dropoff && addressText) {
        details.dropoff = addressText;
      } else if (s === 0 && !details.pickup && addressText) {
        // Fallback: first step = pickup
        details.pickup = addressText;
      } else if (s === steps.length - 1 && !details.dropoff && addressText) {
        // Fallback: last step = dropoff
        details.dropoff = addressText;
      }
    }
  }

  // Text-based scraping from full page text
  var lines = document.body.innerText.split("\n").map(function(l) { return l.trim(); }).filter(Boolean);

  for (var i = 0; i < lines.length; i++) {
    var lower = lines[i].toLowerCase();

    // Pickup
    if (!details.pickup &&
        (lower === "pick up" || lower === "pickup" || lower === "pick-up" ||
         lower.startsWith("pick up") || lower.startsWith("pickup location"))) {
      for (var j = i + 1; j < Math.min(i + 4, lines.length); j++) {
        if (isAddress(lines[j])) { details.pickup = lines[j]; break; }
      }
    }

    // Dropoff
    if (!details.dropoff &&
        (lower === "drop off" || lower === "dropoff" || lower === "drop-off" ||
         lower.startsWith("drop off") || lower.startsWith("dropoff location") ||
         lower === "destination")) {
      for (var j = i + 1; j < Math.min(i + 4, lines.length); j++) {
        if (isAddress(lines[j])) { details.dropoff = lines[j]; break; }
      }
    }

    // Distance — "7.64 kilometres", "8.45 km", "5.2 miles"
    if (!details.distance) {
      var d = lines[i].match(/([\d.]+)\s*(km|mi|miles|kilometers|kilometres)/i);
      if (d) details.distance = d[0];
    }

    // Duration — "23 minutes", "1 hr 5 min", "29 minutes"
    if (!details.duration) {
      var dur = lines[i].match(/(\d+\s*(?:hr|hrs|hour|hours?)\s*)?(\d+\s*(?:min|mins|minutes?))/i);
      if (dur && dur[0].trim()) details.duration = dur[0].trim();
    }

    // Ride type
    if (!details.rideType) {
      var rt = lines[i].match(/\b(UberGo|Uber\s?Go|Premier|UberXL|Uber\s?XL|Uber\s?Auto|Auto|Uber\s?Pool|Pool|Uber\s?Moto|Moto|UberX|Comfort|Green|Uber\s?Intercity|Uber\s?Rentals?|Uber\s?Reserve)\b/i);
      if (rt) details.rideType = rt[0];
    }
  }

  return details;
}

// ══════════════════════════════════════════════════════════════
// CARD INTERACTION HELPERS
// ══════════════════════════════════════════════════════════════
async function clickTripCard(card) {
  // 1. Look for a "Details" button/link
  var els = card.querySelectorAll("a, button");
  for (var i = 0; i < els.length; i++) {
    if (els[i].textContent.trim().toLowerCase() === "details") {
      els[i].click();
      await sleep(300);
      return true;
    }
  }

  // 2. Look for a trip detail link (href containing /trips/ or /trip/)
  //    but NOT help links
  var links = card.querySelectorAll("a[href]");
  for (var i = 0; i < links.length; i++) {
    var href = links[i].getAttribute("href") || "";
    var linkText = links[i].textContent.trim().toLowerCase();
    // Skip help links
    if (linkText === "help" || href.includes("help.uber.com")) continue;
    // Prefer trip detail links
    if (href.includes("/trips/") || href.includes("/trip/")) {
      links[i].click();
      await sleep(300);
      return true;
    }
  }

  // 3. Click any non-help link in the card
  for (var i = 0; i < links.length; i++) {
    var href = links[i].getAttribute("href") || "";
    var linkText = links[i].textContent.trim().toLowerCase();
    if (linkText === "help" || href.includes("help.uber.com")) continue;
    links[i].click();
    await sleep(300);
    return true;
  }

  // 4. Click the card itself (but not on the Help button area)
  //    Find the main content area — the destination/date text, not the Help button
  var textEls = card.querySelectorAll("div, span, p");
  for (var i = 0; i < textEls.length; i++) {
    var elText = textEls[i].textContent.trim();
    // Click on an element that looks like a destination name (not Help, not fare)
    if (elText.length > 2 && elText.length < 100 &&
        !/^help$/i.test(elText) && !/[₹$€£]/.test(elText) &&
        textEls[i].offsetHeight > 0) {
      textEls[i].click();
      await sleep(500);
      var bodyText = document.body.innerText.toLowerCase();
      if (bodyText.includes("pick up") || bodyText.includes("drop off") ||
          bodyText.includes("trip fare") || bodyText.includes("receipt") ||
          bodyText.includes("fare breakdown") || bodyText.includes("trip details") ||
          bodyText.includes("your trip") || bodyText.includes("back to trips")) {
        return true;
      }
      // Didn't navigate — try clicking the card container instead
      break;
    }
  }

  // 5. Last resort: click the card container
  card.click();
  await sleep(500);
  var text = document.body.innerText.toLowerCase();
  return text.includes("pick up") || text.includes("drop off") ||
         text.includes("trip fare") || text.includes("receipt") ||
         text.includes("fare breakdown") || text.includes("trip details") ||
         text.includes("your trip") || text.includes("back to trips");
}

async function goBack() {
  var allClickable = document.querySelectorAll("a, button");

  // 1. Look for "Back to trips" or similar text links
  for (var i = 0; i < allClickable.length; i++) {
    var text = allClickable[i].textContent.trim().toLowerCase();
    if (text.includes("back to trips") || text.includes("back to list") ||
        text.includes("back to activity")) {
      allClickable[i].click();
      await sleep(1500);
      return;
    }
  }

  // 2. Look for aria-label="Back" buttons/links
  var backBtns = document.querySelectorAll(
    '[aria-label="Back"], [aria-label="back"], [aria-label="Go back"]'
  );
  for (var i = 0; i < backBtns.length; i++) {
    if (backBtns[i].offsetHeight > 0) { backBtns[i].click(); await sleep(1500); return; }
  }

  // 3. Any link/button with "back" in text near the top of the page
  for (var i = 0; i < allClickable.length; i++) {
    var text = allClickable[i].textContent.trim().toLowerCase();
    if (text.includes("back") && allClickable[i].offsetHeight > 0) {
      var rect = allClickable[i].getBoundingClientRect();
      if (rect.top < 200) {
        allClickable[i].click();
        await sleep(1500);
        return;
      }
    }
  }

  // 4. Any clickable with SVG in the top area (back arrow icon)
  for (var i = 0; i < allClickable.length; i++) {
    var rect = allClickable[i].getBoundingClientRect();
    if (rect.top < 150 && rect.left < 200 && allClickable[i].querySelector("svg") && allClickable[i].offsetHeight > 0) {
      allClickable[i].click();
      await sleep(1500);
      return;
    }
  }

  // 5. Fallback: browser history back
  window.history.back();
  await sleep(2000);
}

function isAddress(text) {
  if (!text || text.length < 3 || text.length > 250) return false;
  var l = text.toLowerCase();
  if (l.includes("pick up") || l.includes("drop off") || l.includes("pickup") || l.includes("dropoff")) return false;
  if (/^[\d:]+\s*(am|pm)?$/i.test(text)) return false;
  if (/^(help|details|cancel|share|report|receipt|fare|you rode)/i.test(text)) return false;
  return true;
}

// ══════════════════════════════════════════════════════════════
// FIND TRIP CARDS BY FARE (riders.uber.com)
// ══════════════════════════════════════════════════════════════
function getTripCardsByFare() {
  var cards = [];
  var seen = new Set();

  // Strategy 1: Find "Help" buttons and walk up to card containers
  // Each trip card on riders.uber.com has a "Help" button (with optional ⚙ icon)
  var allButtons = document.querySelectorAll("button");
  for (var i = 0; i < allButtons.length; i++) {
    var btnText = allButtons[i].textContent.trim().toLowerCase();
    // Match "Help", "⚙ Help", "⚙Help", or any text ending with "help"
    if (!/\bhelp\b/i.test(btnText)) continue;
    // Skip if this looks like a page-level help link, not a card help button
    if (btnText.length > 20) continue;
    var container = allButtons[i];
    for (var j = 0; j < 10; j++) {
      if (!container.parentElement || container.parentElement === document.body) break;
      container = container.parentElement;
      var fareCount = (container.innerText.match(/[₹$€£]\s*[\d,]+\.\d{2}/g) || []).length;
      if (fareCount === 1 && container.offsetHeight > 50 && container.offsetWidth > 100) break;
    }
    if (/[₹$€£]\s*[\d,]+\.\d{2}/.test(container.innerText) && !seen.has(container)) {
      var fareCount = (container.innerText.match(/[₹$€£]\s*[\d,]+\.\d{2}/g) || []).length;
      if (fareCount <= 2) {
        seen.add(container);
        cards.push(container);
      }
    }
  }
  if (cards.length > 0) return cards;

  // Strategy 2: Find links to individual trip detail pages
  var tripLinks = document.querySelectorAll('a[href*="/trips/"], a[href*="/trip/"]');
  for (var i = 0; i < tripLinks.length; i++) {
    var el = tripLinks[i];
    var container = el;
    for (var j = 0; j < 10; j++) {
      if (!container.parentElement || container.parentElement === document.body) break;
      if (/[₹$€£]\s*[\d,]+\.\d{2}/.test(container.innerText)) break;
      container = container.parentElement;
    }
    if (/[₹$€£]\s*[\d,]+\.\d{2}/.test(container.innerText) && !seen.has(container)) {
      // Only accept if this is an individual card (1-2 fares), not a page-level container
      var fareCount = (container.innerText.match(/[₹$€£]\s*[\d,]+\.\d{2}/g) || []).length;
      if (fareCount <= 2) {
        seen.add(container);
        cards.push(container);
      }
    }
  }
  if (cards.length > 0) return cards;

  // Strategy 3: Find elements containing exactly one fare via TreeWalker
  var fareNodes = [];
  var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    if (/[₹$€£]\s*[\d,]+\.\d{2}/.test(walker.currentNode.textContent.trim())) {
      fareNodes.push(walker.currentNode);
    }
  }
  for (var n = 0; n < fareNodes.length; n++) {
    var card = fareNodes[n].parentElement;
    for (var i = 0; i < 15; i++) {
      if (!card.parentElement || card.parentElement === document.body) break;
      card = card.parentElement;
      if ((card.innerText.match(/[₹$€£]\s*[\d,]+\.\d{2}/g) || []).length === 1) {
        // Make sure it's a reasonable card size (not just a tiny price label)
        if (card.offsetHeight > 40 && card.offsetWidth > 100) break;
      }
    }
    if (!seen.has(card)) {
      seen.add(card);
      var text = card.innerText.trim().toLowerCase();
      if (text !== "more" && text !== "load more") cards.push(card);
    }
  }
  return cards;
}

// ══════════════════════════════════════════════════════════════
// SHARED HELPERS
// ══════════════════════════════════════════════════════════════

async function waitForDomReady() {
  if (document.readyState === "complete" || document.readyState === "interactive") return;
  return new Promise(function(resolve) {
    document.addEventListener("DOMContentLoaded", resolve, { once: true });
  });
}

async function waitForListPage() {
  var isHelpPage = location.hostname.includes("help.uber.com");
  for (var i = 0; i < 50; i++) {
    if (window.__uberScanCancelled) return;
    if (isHelpPage) {
      var cards = document.querySelectorAll('section[data-baseweb="card"], [data-testid="pickup-address"]');
      if (cards.length > 0) { await sleep(400); return; }
    }
    var text = document.body ? document.body.innerText : "";
    var hasFares = /[₹$€£]\s*[\d,]+\.\d{2}/.test(text);
    var hasListIndicator = /past|activity|upcoming/i.test(text) || isHelpPage;
    // Make sure we're NOT on a detail page
    var isDetailPage = /back to trips|your trip|trip details|rate trip/i.test(text);

    if (hasFares && hasListIndicator && !isDetailPage) {
      await sleep(400);
      return;
    }
    if (findMoreButton()) { await sleep(400); return; }
    await sleep(250);
  }
  await sleep(500);
}

// Wait for the detail page to fully load — specifically the "Trip details"
// section with distance/duration, not just the header.
async function waitForDetailContent() {
  // Phase 1: Wait for any detail page indicator
  for (var i = 0; i < 40; i++) {
    if (window.__uberScanCancelled) return;
    var text = document.body.innerText.toLowerCase();
    if (text.includes("trip details") || text.includes("your trip") ||
        text.includes("back to trips") || text.includes("rate trip")) {
      break;
    }
    await sleep(250);
  }

  // Phase 2: Wait specifically for the "Trip details" section with actual data
  // (distance in km/miles, or duration in minutes)
  for (var i = 0; i < 30; i++) {
    if (window.__uberScanCancelled) return;
    var text = document.body.innerText.toLowerCase();
    if ((text.includes("kilometres") || text.includes("kilometers") ||
         text.includes(" km") || text.includes(" mi")) &&
        (text.includes("minutes") || text.includes("mins") || text.includes(" min"))) {
      await sleep(300);
      return;
    }
    // Also check for data-testid elements (help.uber.com)
    if (document.querySelector('[data-testid="pickup-address"]')) {
      await sleep(300);
      return;
    }
    // Check for progress-steps component (riders.uber.com)
    var progressSteps = document.querySelectorAll('ol[data-baseweb="progress-steps"] > li');
    if (progressSteps.length >= 2) {
      await sleep(300);
      return;
    }
    await sleep(300);
  }

  // If we still don't have km/min data, proceed anyway with what we have
  await sleep(500);
}

function findMoreButton() {
  // Try the exact selector from Uber's DOM
  var btn = document.querySelector('button[aria-label="More"]');
  if (btn && btn.offsetHeight > 0) return btn;

  // Exact text matches on buttons
  var allBtns = document.querySelectorAll("button");
  for (var i = 0; i < allBtns.length; i++) {
    var text = allBtns[i].textContent.trim().toLowerCase();
    if ((text === "more" || text === "load more" || text === "show more") && allBtns[i].offsetHeight > 0) return allBtns[i];
  }

  // Also check <a> tags and other clickable elements (some Uber pages use links)
  var allClickable = document.querySelectorAll("a, [role='button']");
  for (var i = 0; i < allClickable.length; i++) {
    var text = allClickable[i].textContent.trim().toLowerCase();
    if ((text === "more" || text === "load more" || text === "show more") && allClickable[i].offsetHeight > 0) return allClickable[i];
  }

  // "next" / "older" buttons
  var allElements = document.querySelectorAll("button, a, [role='button']");
  for (var i = 0; i < allElements.length; i++) {
    var text = allElements[i].textContent.trim().toLowerCase();
    if ((text === "next" || text === "older") && allElements[i].offsetHeight > 0) return allElements[i];
  }
  return null;
}

function getPageSnapshot() {
  var text = document.body ? document.body.innerText : "";
  var fares = text.match(/[₹$€£]\s*[\d,]+\.\d{2}/g) || [];
  // Use total count + last 5 fares so we detect appended content (not just first 5)
  return fares.length + "|" + fares.slice(-5).join("|");
}

async function waitForPageChange(old) {
  for (var i = 0; i < 40; i++) {
    if (window.__uberScanCancelled) return;
    await sleep(250);
    if (getPageSnapshot() !== old) { await sleep(500); return; }
  }
}

function mergeStoredTrips(existing, newTrips) {
  var keys = new Set();
  for (var i = 0; i < existing.length; i++) {
    keys.add(existing[i].date + "|" + existing[i].amount + "|" + existing[i].destination);
  }
  for (var i = 0; i < newTrips.length; i++) {
    var key = newTrips[i].date + "|" + newTrips[i].amount + "|" + newTrips[i].destination;
    if (!keys.has(key)) {
      existing.push(newTrips[i]);
      keys.add(key);
    } else {
      // Update existing trip with new detail data
      for (var j = 0; j < existing.length; j++) {
        var ek = existing[j].date + "|" + existing[j].amount + "|" + existing[j].destination;
        if (ek === key) {
          if (newTrips[i].pickup && !existing[j].pickup) existing[j].pickup = newTrips[i].pickup;
          if (newTrips[i].dropoff && !existing[j].dropoff) existing[j].dropoff = newTrips[i].dropoff;
          if (newTrips[i].distance && !existing[j].distance) existing[j].distance = newTrips[i].distance;
          if (newTrips[i].duration && !existing[j].duration) existing[j].duration = newTrips[i].duration;
          if (newTrips[i].rideType && !existing[j].rideType) existing[j].rideType = newTrips[i].rideType;
          break;
        }
      }
    }
  }
  return existing;
}

function parseFare(fare) {
  if (typeof fare === "number") return fare;
  if (!fare) return 0;
  var cleaned = String(fare).replace(/[^0-9.,\-]/g, "");
  var parts = cleaned.split(".");
  if (parts.length > 1) {
    var intPart = parts.slice(0, -1).join("").replace(/,/g, "");
    return parseFloat(intPart + "." + parts[parts.length - 1]) || 0;
  }
  return parseFloat(cleaned.replace(/,/g, "")) || 0;
}

function safeStorageSet(data) {
  try { chrome.storage.local.set(data); } catch (e) {}
}

function safeStorageGet(keys) {
  try {
    return new Promise(function(resolve) {
      chrome.storage.local.get(keys, function(data) { resolve(data); });
    });
  } catch (e) {
    return Promise.resolve({});
  }
}

function sendProgress(count, phase) {
  try { chrome.runtime.sendMessage({ action: "progress", count: count, phase: phase }); } catch (e) {}
}

function sendStatus(text) {
  try { chrome.runtime.sendMessage({ action: "status", text: text }); } catch (e) {}
}

function sleep(ms) {
  return new Promise(function(resolve) {
    if (window.__uberScanCancelled) { resolve(); return; }
    var id = setTimeout(resolve, ms);
    // Check cancellation every 100ms so we wake up quickly on cancel
    var check = setInterval(function() {
      if (window.__uberScanCancelled) {
        clearTimeout(id);
        clearInterval(check);
        resolve();
      }
    }, 100);
    setTimeout(function() { clearInterval(check); }, ms);
  });
}
