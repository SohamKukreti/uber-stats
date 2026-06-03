/* ══════════════════════════════════════════════════════════════
   UBER SPENDING DASHBOARD
   ══════════════════════════════════════════════════════════════ */

function formatMoney(amount, currency) {
  currency = currency || 'INR';
  try {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: currency }).format(amount);
  } catch (e) {
    return '\u20B9' + amount.toFixed(2);
  }
}

function parseUberDate(dateStr) {
  if (!dateStr) return new Date(NaN);
  var standard = new Date(dateStr);
  if (!isNaN(standard.getTime())) return standard;
  var m = dateStr.match(/(\d{1,2})\s+(\w{3,9})\s*[·•]\s*(\d{1,2}):(\d{2})/);
  if (m) {
    var months = {jan:0,feb:1,mar:2,apr:3,may:4,jun:5,jul:6,aug:7,sep:8,oct:9,nov:10,dec:11,
      january:0,february:1,march:2,april:3,june:5,july:6,august:7,september:8,october:9,november:10,december:11};
    var mo = months[m[2].toLowerCase()];
    if (mo !== undefined) {
      var now = new Date();
      var year = now.getFullYear();
      var d = new Date(year, mo, +m[1], +m[3], +m[4]);
      if (d > now) d.setFullYear(year - 1);
      return d;
    }
  }
  return new Date(NaN);
}

function formatDate(dateStr) {
  if (!dateStr) return '\u2014';
  var d = parseUberDate(dateStr);
  if (isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatCompact(amount) {
  if (amount >= 100000) return (amount / 100000).toFixed(1) + 'L';
  if (amount >= 1000) return (amount / 1000).toFixed(1) + 'K';
  return amount.toFixed(0);
}

var tooltip = document.getElementById('tooltip');
var tooltipLabel = document.getElementById('tooltip-label');
var tooltipValue = document.getElementById('tooltip-value');

function showTooltip(e, label, value) {
  tooltipLabel.textContent = label;
  tooltipValue.textContent = value;
  tooltip.classList.add('active');
  tooltip.style.left = Math.min(e.clientX + 12, window.innerWidth - 160) + 'px';
  tooltip.style.top = (e.clientY - 36) + 'px';
}

function hideTooltip() { tooltip.classList.remove('active'); }

function svgEl(tag, attrs) {
  attrs = attrs || {};
  var el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (var k in attrs) {
    if (attrs.hasOwnProperty(k)) el.setAttribute(k, attrs[k]);
  }
  return el;
}

// ── Line/Area Chart ──

function createLineChart(container, data, opts) {
  opts = opts || {};
  var width = opts.width || 800, height = opts.height || 200;
  var color = opts.color || '#FFFFFF';
  var showArea = opts.showArea !== false;
  var valueFormatter = opts.valueFormatter;
  var yLines = opts.yLines || 4;

  if (!data.length) return;
  var pad = { top: 16, right: 16, bottom: 32, left: 56 };
  var w = width - pad.left - pad.right;
  var h = height - pad.top - pad.bottom;
  var maxVal = Math.max.apply(null, data.map(function(d) { return d.value; }).concat([1]));

  var svg = svgEl('svg', { viewBox: '0 0 ' + width + ' ' + height, class: 'chart-svg' });

  // Y grid
  for (var i = 0; i <= yLines; i++) {
    var y = pad.top + (h / yLines) * i;
    var val = maxVal - (maxVal / yLines) * i;
    svg.appendChild(svgEl('line', { x1: pad.left, y1: y, x2: width - pad.right, y2: y, class: 'chart-grid-line' }));
    var label = svgEl('text', { x: pad.left - 8, y: y + 3, class: 'chart-label', 'text-anchor': 'end' });
    label.textContent = formatCompact(val);
    svg.appendChild(label);
  }

  var points = data.map(function(d, idx) {
    return {
      x: pad.left + (idx / Math.max(data.length - 1, 1)) * w,
      y: pad.top + h - (d.value / maxVal) * h,
      label: d.label, value: d.value
    };
  });

  // Area fill
  if (showArea && points.length > 1) {
    var gid = 'g' + Math.random().toString(36).slice(2);
    var defs = svgEl('defs');
    var lg = svgEl('linearGradient', { id: gid, x1: '0', y1: '0', x2: '0', y2: '1' });
    lg.appendChild(svgEl('stop', { offset: '0%', 'stop-color': color, 'stop-opacity': '0.12' }));
    lg.appendChild(svgEl('stop', { offset: '100%', 'stop-color': color, 'stop-opacity': '0' }));
    defs.appendChild(lg);
    svg.appendChild(defs);

    var area = 'M' + points[0].x + ',' + points[0].y + ' ' +
      points.map(function(p) { return 'L' + p.x + ',' + p.y; }).join(' ') +
      ' L' + points[points.length - 1].x + ',' + (pad.top + h) +
      ' L' + points[0].x + ',' + (pad.top + h) + ' Z';
    svg.appendChild(svgEl('path', { d: area, fill: 'url(#' + gid + ')' }));
  }

  // Line
  if (points.length > 1) {
    svg.appendChild(svgEl('path', {
      d: 'M' + points.map(function(p) { return p.x + ',' + p.y; }).join(' L'),
      stroke: color, class: 'chart-line'
    }));
  }

  // Dots + labels
  var step = Math.max(1, Math.floor(data.length / 10));
  points.forEach(function(p, idx) {
    var dot = svgEl('circle', { cx: p.x, cy: p.y, r: 2.5, fill: color, class: 'chart-dot' });
    dot.addEventListener('mouseenter', function(e) { showTooltip(e, p.label, valueFormatter ? valueFormatter(p.value) : formatCompact(p.value)); });
    dot.addEventListener('mousemove', function(e) { showTooltip(e, p.label, valueFormatter ? valueFormatter(p.value) : formatCompact(p.value)); });
    dot.addEventListener('mouseleave', hideTooltip);
    svg.appendChild(dot);

    if (idx % step === 0 || idx === data.length - 1) {
      var xl = svgEl('text', { x: p.x, y: height - 6, class: 'chart-label', 'text-anchor': 'middle' });
      xl.textContent = p.label;
      svg.appendChild(xl);
    }
  });

  container.appendChild(svg);
}

// ── Bar chart ──

function createBarChart(container, data, opts) {
  opts = opts || {};
  var valueFormatter = opts.valueFormatter;
  var maxItems = opts.maxItems || 10;
  if (!data.length) return;
  var maxVal = Math.max.apply(null, data.slice(0, maxItems).map(function(d) { return d.value; }).concat([1]));

  data.slice(0, maxItems).forEach(function(d, i) {
    var row = document.createElement('div');
    row.className = 'bar-row';
    var pct = (d.value / maxVal) * 100;

    var lbl = document.createElement('div');
    lbl.className = 'bar-label';
    lbl.title = d.label;
    lbl.textContent = d.label;

    var track = document.createElement('div');
    track.className = 'bar-track';
    var fill = document.createElement('div');
    fill.className = 'bar-fill';
    fill.style.width = '0%';
    track.appendChild(fill);

    var val = document.createElement('div');
    val.className = 'bar-value';
    val.textContent = valueFormatter ? valueFormatter(d.value) : d.value;

    row.appendChild(lbl);
    row.appendChild(track);
    row.appendChild(val);
    container.appendChild(row);

    requestAnimationFrame(function() {
      setTimeout(function() { fill.style.width = pct + '%'; }, i * 50);
    });
  });
}

// ── Donut chart ──

function createDonutChart(container, data) {
  if (!data.length) { container.textContent = 'No ride type data'; return; }
  var shades = ['#FFFFFF', '#CCCCCC', '#999999', '#777777', '#555555', '#444444', '#333333', '#222222'];
  var total = data.reduce(function(s, d) { return s + d.value; }, 0);
  var size = 160, thickness = 24;
  var r = (size - thickness) / 2;
  var cx = size / 2, cy = size / 2;
  var circ = 2 * Math.PI * r;

  var svg = svgEl('svg', { width: size, height: size, viewBox: '0 0 ' + size + ' ' + size, class: 'donut-svg' });
  svg.appendChild(svgEl('circle', { cx: cx, cy: cy, r: r, fill: 'none', stroke: '#1A1A1A', 'stroke-width': thickness }));

  var offset = 0;
  data.forEach(function(d, i) {
    var pct = d.value / total;
    var len = circ * pct;
    var gap = circ - len;
    var arc = svgEl('circle', {
      cx: cx, cy: cy, r: r, fill: 'none',
      stroke: shades[i % shades.length],
      'stroke-width': thickness,
      'stroke-dasharray': len + ' ' + gap,
      'stroke-dashoffset': -offset,
      'stroke-linecap': 'butt',
      transform: 'rotate(-90 ' + cx + ' ' + cy + ')'
    });
    arc.addEventListener('mouseenter', function(e) { showTooltip(e, d.label, d.value + ' rides (' + (pct * 100).toFixed(1) + '%)'); });
    arc.addEventListener('mousemove', function(e) { showTooltip(e, d.label, d.value + ' rides (' + (pct * 100).toFixed(1) + '%)'); });
    arc.addEventListener('mouseleave', hideTooltip);
    svg.appendChild(arc);
    offset += len;
  });

  var ct = svgEl('text', { x: cx, y: cy - 4, 'text-anchor': 'middle', class: 'donut-center-text', 'font-size': '22', 'font-weight': '700' });
  ct.textContent = total;
  svg.appendChild(ct);
  var cs = svgEl('text', { x: cx, y: cy + 12, 'text-anchor': 'middle', 'font-size': '10', fill: '#6B6B6B', class: 'donut-sub-text' });
  cs.textContent = 'rides';
  svg.appendChild(cs);
  container.appendChild(svg);

  var legend = document.createElement('div');
  legend.className = 'donut-legend';
  data.forEach(function(d, i) {
    var item = document.createElement('div');
    item.className = 'legend-item';
    var dot = document.createElement('div');
    dot.className = 'legend-dot';
    dot.style.background = shades[i % shades.length];
    var lbl = document.createElement('span');
    lbl.className = 'legend-label';
    lbl.textContent = d.label;
    var vl = document.createElement('span');
    vl.className = 'legend-value';
    vl.textContent = d.value;
    item.appendChild(dot);
    item.appendChild(lbl);
    item.appendChild(vl);
    legend.appendChild(item);
  });
  container.appendChild(legend);
}

// ── Heatmap ──

function createHeatmap(container, tripsByDate) {
  var today = new Date();
  var start = new Date(today);
  start.setFullYear(start.getFullYear() - 1);
  start.setDate(start.getDate() - start.getDay());

  var vals = Object.values(tripsByDate);
  var maxCount = vals.length > 0 ? Math.max.apply(null, vals) : 1;
  var grid = document.createElement('div');
  grid.className = 'heatmap-grid';

  var dayLabels = document.createElement('div');
  dayLabels.className = 'heatmap-day-labels';
  ['', 'M', '', 'W', '', 'F', ''].forEach(function(d) {
    var l = document.createElement('div');
    l.className = 'heatmap-day-label';
    l.textContent = d;
    dayLabels.appendChild(l);
  });
  grid.appendChild(dayLabels);

  var cur = new Date(start);
  while (cur <= today) {
    var col = document.createElement('div');
    col.className = 'heatmap-col';
    for (var day = 0; day < 7; day++) {
      var cell = document.createElement('div');
      cell.className = 'heatmap-cell';
      var dk = cur.getFullYear() + '-' + String(cur.getMonth() + 1).padStart(2, '0') + '-' + String(cur.getDate()).padStart(2, '0');
      var count = tripsByDate[dk] || 0;
      if (count > 0) cell.classList.add('heat-' + Math.min(Math.ceil((count / maxCount) * 5), 5));
      (function(k, c) {
        cell.addEventListener('mouseenter', function(e) { showTooltip(e, k, c + ' ride' + (c !== 1 ? 's' : '')); });
        cell.addEventListener('mousemove', function(e) { showTooltip(e, k, c + ' ride' + (c !== 1 ? 's' : '')); });
        cell.addEventListener('mouseleave', hideTooltip);
      })(dk, count);
      col.appendChild(cell);
      cur.setDate(cur.getDate() + 1);
    }
    grid.appendChild(col);
  }
  container.innerHTML = '';
  container.appendChild(grid);
}

// ── Scatter plot ──

function createScatterPlot(container, points, opts) {
  opts = opts || {};
  var width = opts.width || 800, height = opts.height || 240, currency = opts.currency || 'INR';
  if (!points.length) {
    var msg = document.createElement('p');
    msg.className = 'no-data-msg';
    msg.textContent = 'No distance data available. Run a deep scan for distance details.';
    container.appendChild(msg);
    return;
  }
  var pad = { top: 16, right: 16, bottom: 36, left: 56 };
  var w = width - pad.left - pad.right, h = height - pad.top - pad.bottom;
  var maxDist = Math.max.apply(null, points.map(function(p) { return p.x; }).concat([1]));
  var maxCost = Math.max.apply(null, points.map(function(p) { return p.y; }).concat([1]));

  var svg = svgEl('svg', { viewBox: '0 0 ' + width + ' ' + height, class: 'chart-svg' });
  for (var i = 0; i <= 4; i++) {
    var y = pad.top + (h / 4) * i;
    svg.appendChild(svgEl('line', { x1: pad.left, y1: y, x2: width - pad.right, y2: y, class: 'chart-grid-line' }));
    var vl = svgEl('text', { x: pad.left - 8, y: y + 3, class: 'chart-label', 'text-anchor': 'end' });
    vl.textContent = formatCompact(maxCost - (maxCost / 4) * i);
    svg.appendChild(vl);
  }
  for (var j = 0; j <= 4; j++) {
    var x = pad.left + (w / 4) * j;
    var xl = svgEl('text', { x: x, y: height - 6, class: 'chart-label', 'text-anchor': 'middle' });
    xl.textContent = ((maxDist / 4) * j).toFixed(1) + ' km';
    svg.appendChild(xl);
  }
  points.forEach(function(p) {
    var cx = pad.left + (p.x / maxDist) * w;
    var cy = pad.top + h - (p.y / maxCost) * h;
    var dot = svgEl('circle', { cx: cx, cy: cy, r: 3, class: 'scatter-dot' });
    dot.addEventListener('mouseenter', function(e) { showTooltip(e, p.x.toFixed(1) + ' km', formatMoney(p.y, currency)); });
    dot.addEventListener('mousemove', function(e) { showTooltip(e, p.x.toFixed(1) + ' km', formatMoney(p.y, currency)); });
    dot.addEventListener('mouseleave', hideTooltip);
    svg.appendChild(dot);
  });
  container.appendChild(svg);
}

// ── Main render ──

function renderDashboard(trips) {
  trips.sort(function(a, b) { return parseUberDate(a.date) - parseUberDate(b.date); });
  var currency = (trips[0] && trips[0].currency) || 'INR';
  var paidTrips = trips.filter(function(t) { return t.status !== 'CANCELLED' || t.amount > 0; });
  var totalAmount = paidTrips.reduce(function(s, t) { return s + (t.amount || 0); }, 0);
  var avgAmount = paidTrips.length > 0 ? totalAmount / paidTrips.length : 0;
  var maxTrip = paidTrips.reduce(function(max, t) { return (t.amount || 0) > (max.amount || 0) ? t : max; }, paidTrips[0] || {});
  var sorted = trips.filter(function(t) { return t.date; }).sort(function(a, b) { return parseUberDate(a.date) - parseUberDate(b.date); });
  var firstDate = sorted.length ? parseUberDate(sorted[0].date) : null;
  var lastDate = sorted.length ? parseUberDate(sorted[sorted.length - 1].date) : null;

  // Hero
  document.getElementById('hero-amount').textContent = formatMoney(totalAmount, currency);
  document.getElementById('hero-rides').textContent = trips.length;
  document.getElementById('nav-rides').textContent = trips.length;
  document.getElementById('nav-total').textContent = formatMoney(totalAmount, currency);
  if (firstDate && lastDate && !isNaN(firstDate) && !isNaN(lastDate)) {
    var fmt = function(d) { return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' }); };
    document.getElementById('hero-range').textContent = fmt(firstDate) + ' \u2014 ' + fmt(lastDate);
  }

  // Stats
  document.getElementById('stat-avg').textContent = formatMoney(avgAmount, currency);
  document.getElementById('stat-max').textContent = formatMoney(maxTrip ? maxTrip.amount || 0 : 0, currency);
  document.getElementById('stat-max-date').textContent = formatDate(maxTrip ? maxTrip.date : null);

  var totalKm = 0;
  trips.forEach(function(t) {
    if (!t.distance) return;
    var km = t.distance.match(/([\d.]+)\s*(km|kilometers)/i);
    var mi = t.distance.match(/([\d.]+)\s*(mi|miles)/i);
    if (km) totalKm += parseFloat(km[1]);
    else if (mi) totalKm += parseFloat(mi[1]) * 1.60934;
  });
  document.getElementById('stat-distance').textContent = totalKm > 0 ? totalKm.toFixed(1) + ' km' : '\u2014';

  var totalMin = 0;
  trips.forEach(function(t) {
    if (!t.duration) return;
    var hrs = t.duration.match(/(\d+)\s*(?:hr|hrs|hour|hours)/i);
    var mins = t.duration.match(/(\d+)\s*(?:min|mins|minutes?)/i);
    if (hrs) totalMin += parseInt(hrs[1]) * 60;
    if (mins) totalMin += parseInt(mins[1]);
  });
  var tH = Math.floor(totalMin / 60), tM = totalMin % 60;
  document.getElementById('stat-time').textContent = totalMin > 0 ? (tH > 0 ? tH + 'h ' + tM + 'm' : tM + ' min') : '\u2014';
  document.getElementById('stat-first').textContent = formatDate(sorted[0] ? sorted[0].date : null);
  document.getElementById('stat-latest').textContent = formatDate(sorted[sorted.length - 1] ? sorted[sorted.length - 1].date : null);

  // Monthly data
  var monthlyData = {}, monthlyCount = {};
  trips.forEach(function(t) {
    if (!t.date) return;
    var d = parseUberDate(t.date);
    if (isNaN(d.getTime())) return;
    var key = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
    monthlyData[key] = (monthlyData[key] || 0) + (t.amount || 0);
    monthlyCount[key] = (monthlyCount[key] || 0) + 1;
  });
  var sortedMonths = Object.keys(monthlyData).sort();
  var mn = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

  // Spending chart
  var spendingData = sortedMonths.map(function(m) {
    var p = m.split('-');
    return { label: mn[+p[1] - 1] + " '" + p[0].slice(2), value: monthlyData[m] };
  });
  createLineChart(document.getElementById('spending-chart'), spendingData, {
    color: '#FFFFFF', valueFormatter: function(v) { return formatMoney(v, currency); }
  });

  if (sortedMonths.length >= 2) {
    var lastM = monthlyData[sortedMonths[sortedMonths.length - 1]];
    var prevM = monthlyData[sortedMonths[sortedMonths.length - 2]];
    var chg = prevM > 0 ? ((lastM - prevM) / prevM * 100) : 0;
    document.getElementById('spending-trend-badge').textContent = (chg >= 0 ? '+' : '') + chg.toFixed(0) + '% vs prev month';
  }

  // Ride type donut
  var rideTypes = {};
  trips.forEach(function(t) { var type = t.rideType || 'Unknown'; rideTypes[type] = (rideTypes[type] || 0) + 1; });
  var rtData = Object.entries(rideTypes).sort(function(a, b) { return b[1] - a[1]; }).slice(0, 8).map(function(e) { return { label: e[0], value: e[1] }; });
  createDonutChart(document.getElementById('ride-type-chart'), rtData);

  // Time of day
  var timeSlots = { Morning: 0, Afternoon: 0, Evening: 0, Night: 0 };
  trips.forEach(function(t) {
    if (!t.date) return;
    var d = parseUberDate(t.date);
    if (isNaN(d.getTime())) return;
    var h = d.getHours();
    if (h >= 5 && h < 12) timeSlots.Morning++;
    else if (h >= 12 && h < 17) timeSlots.Afternoon++;
    else if (h >= 17 && h < 21) timeSlots.Evening++;
    else timeSlots.Night++;
  });
  var maxTS = Math.max.apply(null, Object.values(timeSlots).concat([1]));
  var tc = document.getElementById('time-chart');
  var tcColors = { Morning: 'time-morning', Afternoon: 'time-afternoon', Evening: 'time-evening', Night: 'time-night' };
  var tcRanges = { Morning: '5am\u201312pm', Afternoon: '12pm\u20135pm', Evening: '5pm\u20139pm', Night: '9pm\u20135am' };
  var si = 0;
  Object.entries(timeSlots).forEach(function(entry) {
    var slot = entry[0], count = entry[1];
    var pct = (count / maxTS) * 100;
    var row = document.createElement('div');
    row.className = 'time-bar-row';
    var lbl = document.createElement('div');
    lbl.className = 'time-bar-label';
    lbl.textContent = slot;
    lbl.appendChild(document.createElement('br'));
    var sub = document.createElement('span');
    sub.className = 'time-bar-sub';
    sub.textContent = tcRanges[slot];
    lbl.appendChild(sub);
    var track = document.createElement('div');
    track.className = 'time-bar-track';
    var fill = document.createElement('div');
    fill.className = 'time-bar-fill ' + tcColors[slot];
    fill.style.width = '0%';
    fill.textContent = count;
    track.appendChild(fill);
    row.appendChild(lbl);
    row.appendChild(track);
    tc.appendChild(row);
    var idx = si;
    requestAnimationFrame(function() { setTimeout(function() { fill.style.width = Math.max(pct, 8) + '%'; }, idx * 80); });
    si++;
  });

  // Heatmap
  var tripsByDate = {};
  trips.forEach(function(t) {
    if (!t.date) return;
    var d = parseUberDate(t.date);
    if (isNaN(d.getTime())) return;
    tripsByDate[d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')] = (tripsByDate[d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')] || 0) + 1;
  });
  createHeatmap(document.getElementById('heatmap-container'), tripsByDate);
  document.getElementById('heatmap-badge').textContent = Object.keys(tripsByDate).length + ' active days';

  // Top destinations
  var destCounts = {};
  trips.forEach(function(t) { var dest = t.destination || t.dropoff || ''; if (dest) destCounts[dest] = (destCounts[dest] || 0) + 1; });
  var topDests = Object.entries(destCounts).sort(function(a, b) { return b[1] - a[1]; }).slice(0, 8).map(function(e) { return { label: e[0], value: e[1] }; });
  createBarChart(document.getElementById('destinations-chart'), topDests, { valueFormatter: function(v) { return v + ' rides'; } });

  // Yearly
  var yearlyData = {};
  trips.forEach(function(t) {
    if (!t.date) return;
    var d = parseUberDate(t.date);
    if (isNaN(d.getTime())) return;
    var yr = d.getFullYear();
    if (!yearlyData[yr]) yearlyData[yr] = { total: 0, count: 0 };
    yearlyData[yr].total += t.amount || 0;
    yearlyData[yr].count++;
  });
  var yc = document.getElementById('yearly-chart');
  var years = Object.keys(yearlyData).sort();
  var maxY = Math.max.apply(null, years.map(function(y) { return yearlyData[y].total; }).concat([1]));
  var bars = document.createElement('div');
  bars.className = 'yearly-bars';
  years.forEach(function(year, i) {
    var pct = (yearlyData[year].total / maxY) * 160;
    var g = document.createElement('div');
    g.className = 'yearly-bar-group';
    var v = document.createElement('div');
    v.className = 'yearly-bar-value';
    v.textContent = formatCompact(yearlyData[year].total);
    var b = document.createElement('div');
    b.className = 'yearly-bar';
    b.style.height = '0px';
    b.title = formatMoney(yearlyData[year].total, currency);
    var l = document.createElement('div');
    l.className = 'yearly-bar-label';
    l.textContent = year;
    g.appendChild(v);
    g.appendChild(b);
    g.appendChild(l);
    bars.appendChild(g);
    requestAnimationFrame(function() { setTimeout(function() { b.style.height = pct + 'px'; }, i * 80); });
  });
  yc.appendChild(bars);

  // Rides per month
  createLineChart(document.getElementById('frequency-chart'), sortedMonths.map(function(m) {
    var p = m.split('-');
    return { label: mn[+p[1] - 1] + " '" + p[0].slice(2), value: monthlyCount[m] };
  }), { color: '#999999', valueFormatter: function(v) { return v + ' rides'; } });

  // Average fare trend
  createLineChart(document.getElementById('avg-fare-chart'), sortedMonths.map(function(m) {
    var p = m.split('-');
    return { label: mn[+p[1] - 1] + " '" + p[0].slice(2), value: monthlyCount[m] > 0 ? monthlyData[m] / monthlyCount[m] : 0 };
  }), { color: '#666666', valueFormatter: function(v) { return formatMoney(v, currency); } });

  // Scatter
  var scatterPts = [];
  trips.forEach(function(t) {
    if (!t.distance || !t.amount) return;
    var km = 0;
    var kmM = t.distance.match(/([\d.]+)\s*(km|kilometers)/i);
    var miM = t.distance.match(/([\d.]+)\s*(mi|miles)/i);
    if (kmM) km = parseFloat(kmM[1]);
    else if (miM) km = parseFloat(miM[1]) * 1.60934;
    if (km > 0) scatterPts.push({ x: km, y: t.amount });
  });
  createScatterPlot(document.getElementById('scatter-chart'), scatterPts, { currency: currency });

  // Top 10 rides
  var topRides = paidTrips.slice().sort(function(a, b) { return (b.amount || 0) - (a.amount || 0); }).slice(0, 10);
  var rl = document.getElementById('top-rides-list');
  topRides.forEach(function(trip, i) {
    var route = trip.pickup && (trip.dropoff || trip.destination)
      ? trip.pickup + ' \u2192 ' + (trip.dropoff || trip.destination)
      : trip.destination || trip.pickup || trip.rideType || '';
    var item = document.createElement('div');
    item.className = 'ride-item';
    var rank = document.createElement('div');
    rank.className = 'ride-rank' + (i < 3 ? ' top-3' : '');
    rank.textContent = String(i + 1).padStart(2, '0');
    var info = document.createElement('div');
    info.className = 'ride-info';
    var dateEl = document.createElement('div');
    dateEl.className = 'ride-date';
    dateEl.textContent = formatDate(trip.date);
    info.appendChild(dateEl);
    if (route) {
      var routeEl = document.createElement('div');
      routeEl.className = 'ride-route';
      routeEl.textContent = route;
      info.appendChild(routeEl);
    }
    var amt = document.createElement('div');
    amt.className = 'ride-amount';
    amt.textContent = formatMoney(trip.amount || 0, currency);
    item.appendChild(rank);
    item.appendChild(info);
    item.appendChild(amt);
    rl.appendChild(item);
  });

  // Show
  document.getElementById('loading-screen').classList.add('hidden');
  document.getElementById('topnav').classList.add('visible');
  document.getElementById('dashboard').classList.add('visible');

  requestAnimationFrame(function() {
    var obs = new IntersectionObserver(function(entries) {
      entries.forEach(function(e) { if (e.isIntersecting) { e.target.classList.add('visible'); obs.unobserve(e.target); } });
    }, { threshold: 0.1 });
    document.querySelectorAll('.reveal').forEach(function(el) { obs.observe(el); });
  });
}

// ── Load ──

document.addEventListener('DOMContentLoaded', function() {
  var safety = setTimeout(function() {
    document.getElementById('loading-screen').classList.add('hidden');
    document.getElementById('no-data-screen').classList.add('active');
  }, 3000);

  try {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      chrome.storage.local.get(['uberTrips'], function(data) {
        clearTimeout(safety);
        if (chrome.runtime.lastError) {
          document.getElementById('loading-screen').classList.add('hidden');
          document.getElementById('no-data-screen').classList.add('active');
          return;
        }
        if (data.uberTrips && data.uberTrips.length > 0) {
          setTimeout(function() { renderDashboard(data.uberTrips); }, 300);
        } else {
          document.getElementById('loading-screen').classList.add('hidden');
          document.getElementById('no-data-screen').classList.add('active');
        }
      });
    } else {
      clearTimeout(safety);
      document.getElementById('loading-screen').classList.add('hidden');
      document.getElementById('no-data-screen').classList.add('active');
    }
  } catch (err) {
    clearTimeout(safety);
    document.getElementById('loading-screen').classList.add('hidden');
    document.getElementById('no-data-screen').classList.add('active');
  }
});
