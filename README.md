# Uber Stats

A Chrome extension that scans your Uber ride history and shows you exactly how much you've spent — with a full analytics dashboard.

## What it does

- Scans all your Uber trips directly from your browser
- Shows total spending, ride counts, averages, and more
- Full-page dashboard with charts: spending over time, ride frequency heatmap, top destinations, yearly comparisons, and more
- All data stays local in your browser — nothing is sent anywhere

## Installation

1. Download or clone this repository
2. Open `chrome://extensions` in Chrome
3. Enable **Developer mode** (toggle in the top right)
4. Click **Load unpacked** and select this folder
5. The Uber Stats icon will appear in your extensions toolbar

## How to use

### Step 1 — Go to your Uber trips page

Open [https://riders.uber.com/trips](https://riders.uber.com/trips) in Chrome and make sure you're logged in. You should see your trip history.

### Step 2 — Open the extension

Click the **Uber Stats** icon in your Chrome toolbar. You'll see two scan options:

- **Quick Stats** — Scans prices and dates from the visible page text. Fast, but less detailed.
- **Deep Stats** — Clicks into each trip to get full details: pickup/dropoff addresses, distance, duration, and ride type. Slower but gives you the complete picture.

### Step 3 — Wait for the scan

The extension will scroll through your trip history and collect data. You'll see a progress bar and trip count updating in real time. You can click **Stop Scan** at any time to see partial results.

### Step 4 — View your results

Once the scan finishes, you'll see a summary with:

- Total amount spent
- Number of rides
- Average per ride
- Most expensive ride
- Top destinations
- Yearly and monthly breakdowns
- Top 10 most expensive rides

### Step 5 — Open the full dashboard

Click **Open Full Dashboard** to see a full-page analytics view with interactive charts:

- Spending over time (line chart)
- Ride type breakdown (donut chart)
- Time of day distribution
- Ride frequency heatmap (like GitHub contributions)
- Top destinations (bar chart)
- Yearly spending comparison
- Rides per month
- Average fare trend
- Distance vs cost scatter plot
- Top 10 most expensive rides

## Tips

- **Re-scan anytime** — Click the refresh button in the popup to scan for new rides. New trips are merged with your existing data.
- **Deep scan after quick scan** — Run a quick scan first to get totals fast, then run a deep scan later to fill in distances, durations, and routes.
- **Data persists** — Your scanned data is saved locally so you don't need to re-scan every time you open the extension.
- **Clear data** — Use the "Clear saved data" button at the bottom of the results screen to start fresh.

## Privacy

All data is stored locally in your browser using Chrome's storage API. No data is ever sent to any server. The extension only runs on `riders.uber.com` and `help.uber.com`.

## Files

```
manifest.json     — Extension configuration
popup.html/css/js — Extension popup UI
views.html/css/js — Full-page analytics dashboard
content.js        — Trip scraping logic (runs on Uber's site)
icons/            — Extension icons
```
