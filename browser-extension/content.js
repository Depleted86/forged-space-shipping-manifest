// Content script for https://forgedspace.com/*. Scrapes storage/Corp
// Store/Assembler Plans rows and relays them to background.js for sync
// (see checkStorage()/checkCorpStore()/checkAssemblerPlans() below - none
// of that ever modifies the page's own DOM, purely reads it), AND hosts
// the in-page "Manifest" overlay (js/overlay-manifest.js) plus its Add
// Blueprint modal (js/overlay-blueprint-modal.js).
//
// The overlay approach replaces an earlier floating popup-type browser
// window (popup.html/popup.js, now removed). That relied on the OS window
// manager's own "always on top" - not a real WebExtension capability
// (browser.windows has no such option, by design, on every browser) - so
// it only ever actually stayed above the game on setups where the user's
// own window manager provided that themselves. An in-page overlay, appended
// directly into this same document at the highest stacking context, has no
// such dependency: it's part of the page's own render tree, so it's
// guaranteed to sit above the game's own UI everywhere, on every platform,
// with no window-manager cooperation needed at all. It lives inside a
// Shadow DOM (see overlay-manifest.js's initManifestOverlay()) so its own
// styles can never leak into or collide with the game's, and vice versa.
//
// Loaded as a classic (non-module) content script - Firefox's WebExtension
// manifest schema doesn't recognize the content_scripts "type" property
// Chrome MV3 added for declaring module-type content scripts (confirmed via
// Firefox's own "unexpected property" warning when it was set), so this
// file can't use a static top-level `import` the way overlay-manifest.js/
// overlay-blueprint-modal.js do between themselves and storage.js/
// calc-engine.js/catalog.js/dom-helpers.js. Instead, the overlay is pulled
// in with a dynamic import() at the bottom of this file - that works from a
// classic script in every browser with no manifest declaration at all,
// since dynamic import() isn't tied to the parent script's own module-ness.
// browser-compat.js is loaded the older way instead, as its own separate
// classic script listed before this one in manifest.json, since it needs to
// run before anything below calls browser.* .

// Storage screen: each item is a row like
//   <div class="p-3 rounded border cursor-pointer transition-colors
//                bg-gray-800/30 border-gray-600/30 hover:border-blue-500/40">
//     <div class="font-medium text-cyan-100 text-sm">Chloracite Ore</div>
//     <div class="text-xs text-gray-400">19 units</div>
//     ...
// confirmed via live inspection - not virtualized, all rows exist in the DOM
// at once even when scrolled out of view.
// No cursor-pointer: with the Ore Hold tab selected the game disables
// withdrawals and marks every row cursor-default instead.
const STORAGE_ROW_SELECTOR = 'div[class*="bg-gray-800/30"][class*="border-gray-600/30"]';
const STORAGE_NAME_SELECTOR = ".font-medium.text-cyan-100.text-sm";
const STORAGE_QTY_SELECTOR = ".text-xs.text-gray-400";
const STORAGE_POLL_MS = 2000;

let lastStorageSnapshot = null;

// The Commercial Storage window (Promenade > Storage Facility) puts Ship
// Cargo and Commercial Storage side by side, so rows are only read from the
// column under the "Commercial Storage" heading - cargo items must never be
// counted as stored. That column's header also has an "N items" badge, and
// the window a "Search items..." box: the list is only complete (safe to
// replace the stored inventory with, so used-up items drop to 0) when the
// search is empty AND every badged item was read. Anything less is merged
// by background.js instead.
function storageColumn() {
  for (const h4 of document.querySelectorAll("h4")) {
    if (h4.textContent.trim() === "Commercial Storage") return h4.closest(".space-y-4") || h4.parentElement.parentElement;
  }
  return null;
}

function storageListIsComplete(column, rowCount) {
  const search = document.querySelector('input[placeholder^="Search items"]');
  if (search && search.value.trim() !== "") return false;
  const badge = [...column.querySelectorAll("div")].map((el) => el.textContent.trim().match(/^([\d,]+) items?$/)).find(Boolean);
  return !!badge && parseInt(badge[1].replace(/,/g, ""), 10) === rowCount;
}

// Scrapes whatever storage rows are currently in the DOM. Returns
// {items: [], complete: false} if the storage screen isn't open.
function scrapeStorageRows() {
  const column = storageColumn();
  const rows = (column || document).querySelectorAll(STORAGE_ROW_SELECTOR);
  const items = [];
  rows.forEach((row) => {
    const nameEl = row.querySelector(STORAGE_NAME_SELECTOR);
    const qtyEl = row.querySelector(STORAGE_QTY_SELECTOR);
    if (!nameEl || !qtyEl) return;
    const name = nameEl.textContent.trim();
    // "1,276 units" - strip thousands separators before parseFloat, which
    // would otherwise stop at the comma and read this as 1.
    const quantity = parseFloat(qtyEl.textContent.replace(/,/g, ""));
    if (!name || Number.isNaN(quantity)) return;
    items.push({ name, quantity });
  });
  return { items, complete: !!column && items.length > 0 && storageListIsComplete(column, items.length) };
}

// Commercial Storage as rebuilt by the game on 2026-11-06: one panel
// (".fsx.sto", titled "Commercial Storage") with the ship's cargo hold in its
// left column and storage as a list of tiles in the middle -
//   <div class="tile" role="option">
//     <button class="tick" aria-label="Pick Abaron to withdraw"></button>
//     ...<div class="nm"><i></i>Abaron</div>...
//     <div class="q">41,374 units</div>
// grouped under Ore / Refined / Planet resources / Solar gases / Items
// headings. Only tiles inside the storage list are read, so cargo-hold rows
// (".srow") never count as stored. The list is complete when the search box
// is empty, the "Show" filter is on "All N" and all N tiles were read.
//
// Read by what the game shows and labels for screen readers - the list's
// "Your storage" name, each tile's "N units" text and its "Pick <name> to
// withdraw" checkbox - before its style classes, which a restyle is far more
// likely to rename. The classes are only a fallback.
const STORAGE_PANEL_TITLE = "Commercial Storage";
const STORAGE_UNITS_TEXT = /^([\d,.]+)\s*units?$/i;

function storageList() {
  const labelled = document.querySelector('[role="listbox"][aria-label="Your storage"]');
  if (labelled) return labelled;
  for (const panel of document.querySelectorAll(".fsx.sto")) {
    const title = panel.querySelector(".ttl");
    if (title && title.textContent.trim() === STORAGE_PANEL_TITLE) return panel.querySelector('[role="listbox"]') || panel.querySelector(".list");
  }
  return null;
}

function storageTileName(tile) {
  const nameEl = tile.querySelector(".nm");
  if (nameEl && nameEl.textContent.trim()) return nameEl.textContent.trim();
  for (const el of tile.querySelectorAll("[aria-label]")) {
    const pick = el.getAttribute("aria-label").match(/^Pick (.+) to withdraw$/);
    if (pick) return pick[1].trim();
  }
  return null;
}

// The element reading "41,347 units" - by its whole text, since the game
// splits it across tags ("41,347<small> units</small>" since the
// 2026-11-07 update). Only an element whose text is exactly that matches,
// so the tile itself, the credit value ("1,695,227 CR") and the rest don't.
function storageTileQuantity(tile) {
  for (const el of tile.querySelectorAll("*")) {
    const units = el.textContent.replace(/\s+/g, " ").trim().match(STORAGE_UNITS_TEXT);
    if (units) return parseFloat(units[1].replace(/,/g, ""));
  }
  return null;
}

// How many kinds the whole storage holds: the "Show" filter's "All N"
// button, or the header's "N kinds" chip. null when the filter is on
// something other than All (the list is a subset) or neither is found.
function storageTotalKinds(panel) {
  const show = panel.querySelector('[role="group"][aria-label="Show"]');
  if (show) {
    const pressed = show.querySelector('button[aria-pressed="true"]');
    const all = pressed && pressed.textContent.trim().match(/^All ([\d,]+)$/);
    return all ? parseInt(all[1].replace(/,/g, ""), 10) : null;
  }
  for (const el of panel.querySelectorAll("span, div")) {
    const kinds = el.textContent.trim().match(/^([\d,]+) kinds$/);
    if (kinds) return parseInt(kinds[1].replace(/,/g, ""), 10);
  }
  return null;
}

function scrapeStoragePanel() {
  const list = storageList();
  if (!list) return { items: [], complete: false };
  let tiles = list.querySelectorAll('[role="option"]');
  if (tiles.length === 0) tiles = list.querySelectorAll(".tile");
  const items = [];
  tiles.forEach((tile) => {
    const name = storageTileName(tile);
    const quantity = storageTileQuantity(tile);
    if (!name || quantity === null || Number.isNaN(quantity)) return;
    items.push({ name, quantity });
  });
  const panel = list.closest("[data-panel-open]") || list.closest(".fsx") || document;
  const search = panel.querySelector('input[type="search"]');
  const searching = !!search && search.value.trim() !== "";
  const complete = items.length > 0 && !searching && storageTotalKinds(panel) === items.length;
  return { items, complete };
}

// Offices > Store screen: two side-by-side panels - "Your Commercial
// Storage" and "Corp Store" - share IDENTICAL row markup/classes (an indigo
// theme, different from the gray/cyan storage-transfer screen above), so row
// classes alone can't tell them apart. Both are scoped by first finding the
// panel whose header text matches, then only scraping rows inside that
// specific panel.
//
// "Your Commercial Storage" here is the SAME personal storage as the
// ship-cargo-transfer screen above - just a second place the game happens to
// display it - so it feeds the exact same fsc-storage-scrape message/
// handleStorageScrape() pipeline as that screen (see checkStorage() below),
// not a separate one. "Corp Store" is a genuinely different, shared pool and
// gets its own message type/pipeline (see checkCorpStore()).
const INDIGO_ROW_SELECTOR = 'div[class*="cursor-pointer"][class*="bg-indigo-950/30"][class*="border-indigo-500/15"]';
const INDIGO_HEADER_SELECTOR = "div.flex.items-center.justify-between.mb-2";
const CORP_POLL_MS = 2000;

let lastCorpSnapshot = null;

function findIndigoPanel(headerText) {
  const headers = document.querySelectorAll(INDIGO_HEADER_SELECTOR);
  for (const header of headers) {
    if (header.textContent.includes(headerText)) return header.parentElement;
  }
  return null;
}

// Each row is:
//   <div class="p-3 rounded border ... bg-indigo-950/30 border-indigo-500/15">
//     <div class="flex items-center justify-between gap-2">
//       <div class="flex-1 min-w-0">
//         <div class="text-sm font-medium truncate text-indigo-100">Abaron</div>
//         <div class="text-xs text-indigo-400/50">14,593 units</div>
//       ...
// Reads name/qty by position within that info div rather than matching the
// qty div's own class directly, since text-indigo-400/50 contains a slash
// that would need escaping as a bare CSS class selector.
function scrapeIndigoPanelRows(panel) {
  if (!panel) return [];
  const rows = panel.querySelectorAll(INDIGO_ROW_SELECTOR);
  const items = [];
  rows.forEach((row) => {
    const infoEl = row.querySelector(".flex-1.min-w-0");
    if (!infoEl) return;
    const nameEl = infoEl.children[0];
    const qtyEl = infoEl.children[1];
    if (!nameEl || !qtyEl) return;
    const name = nameEl.textContent.trim();
    const quantity = parseFloat(qtyEl.textContent.replace(/,/g, ""));
    if (!name || Number.isNaN(quantity)) return;
    items.push({ name, quantity });
  });
  return items;
}

function scrapeCommercialStoragePanelRows() {
  return scrapeIndigoPanelRows(findIndigoPanel("Your Commercial Storage"));
}

function scrapeCorpStoreRows() {
  return scrapeIndigoPanelRows(findIndigoPanel("Corp Store"));
}

function checkCorpStore() {
  const items = scrapeCorpStoreRows();
  if (items.length === 0) return;
  const snapshot = JSON.stringify(items);
  if (snapshot === lastCorpSnapshot) return;
  // Only marked "sent" once background.js actually confirms it (see its
  // onMessage listener's sendResponse() call) - not optimistically before
  // sending. A dropped/failed send otherwise gets silently marked as
  // already-handled here, with the poll loop never retrying it since the
  // snapshot comparison above would keep matching on every future tick.
  browser.runtime
    .sendMessage({ type: "fsc-corp-store-scrape", items })
    .then(() => { lastCorpSnapshot = snapshot; })
    .catch(noteSendError);
}

// Same bounded-polling approach as elsewhere in this project - a plain
// interval, not a MutationObserver, since a first version using
// observer.observe(document.body, {subtree: true}) tripped Firefox's "this
// extension is slowing down your browser" warning on this live, frequently
// re-rendering game UI. A single querySelectorAll() every 2s is cheap and
// bounded by comparison. Only sends a message (and thus only triggers a
// storage.local write in background.js) when the scraped snapshot actually
// changed since the last tick, so leaving the storage screen open and idle
// doesn't write every 2s.
// The storage screen is on the page - its "Your storage" list, or its own
// title bar (.ttl, so a station's "Commercial Storage" service card isn't
// taken for it) - and shows quantities ("N units"): an empty storage shows
// none, so it never reads as unreadable. The service card plus a "202 units
// delivered" turn-in line on the same Promenade used to pass this.
function storageScreenOpen() {
  const list = storageList();
  const title = [...document.querySelectorAll(".ttl")].find((el) => el.textContent.trim() === STORAGE_PANEL_TITLE);
  const panel = (list || title)?.closest("[data-panel-open]");
  return !!panel && /\d\s+units?\b/i.test(panel.textContent);
}

function checkStorage() {
  // Personal storage shows up on different screens with entirely different
  // markup - the Commercial Storage panel (tiles, current), the older
  // ship-cargo-transfer screen (gray/cyan) and the Offices > Store screen's
  // "Your Commercial Storage" panel (indigo). Only one is ever open/rendered
  // at a time, so try them in that order - either way the result feeds the
  // same fsc-storage-scrape pipeline, so personal inventory updates
  // identically no matter which one the player happens to have open.
  const panel = scrapeStoragePanel();
  const docking = panel.items.length > 0 ? panel : scrapeStorageRows();
  // The Offices panel has no way to tell a filtered list from a full one,
  // so it's always merged.
  const items = docking.items.length > 0 ? docking.items : scrapeCommercialStoragePanelRows();
  const complete = docking.items.length > 0 && docking.complete;
  reportScreenRead("Commercial Storage", items.length === 0 && storageScreenOpen(), items.length > 0);
  if (items.length > 0 && setupWindows) setupWindows.noteRead("storage");
  if (items.length === 0) {
    // Screen closed - forget what was last sent, so reopening it always
    // resyncs (the stored inventory may have changed meanwhile, e.g. from
    // refining batches entered in the Manifest or edits on the dashboard).
    lastStorageSnapshot = null;
    return;
  }
  const snapshot = JSON.stringify([items, complete]);
  if (snapshot === lastStorageSnapshot) return;
  // See checkCorpStore()'s comment - only marked "sent" once confirmed.
  browser.runtime
    .sendMessage({ type: "fsc-storage-scrape", items, complete })
    .then(() => { lastStorageSnapshot = snapshot; })
    .catch(noteSendError);
}

// Assembly Facility > Configure Production: the list of plans the player
// can queue at an Assembler, one card per plan - name, output rate,
// unlock gates, and a "Required Resources" chip list. Coops removed the old
// Item Database > Assembler Plans screen (a browsable database of EVERY
// plan) in the late-October 2026 update; this panel replaced it as the only
// place recipes appear, and it lists only plans the player already knows.
// That's fine here because handleAssemblerScrape() in background.js only
// ever adds/updates the plans it's sent and never prunes the rest, so plans
// imported earlier (or hand-entered) for still-locked items are kept.
//
// Cards are found by their "Required Resources" label text rather than by
// Tailwind classes or grid widths - the previous scraper keyed on an exact
// grid-template string and broke silently the moment the layout changed.
// Category filter tabs (All/Drones/Commodities/...) just show a subset of
// the same cards, so whichever tab is open is scraped as-is - it never
// clicks a tab itself, since that would be automating the page rather than
// just reading it. Both the Personal and Corporation tabs show the same
// plans. Feeds the Assembly tab only - Blueprints stay hand-entered (see
// js/tab-blueprints.js).
const ASSEMBLER_PANEL_TITLE = "Assembly Facility";
const ASSEMBLER_RESOURCES_LABEL = /^Required Resources\b/i;
const ASSEMBLER_POLL_MS = 2000;

// A chip's text without any struck-through part. Once R&D has cut a plan's
// cost the card shows the old amount struck through right before the new
// one ("<span class=line-through>22</span>15x White Iron"), and plain
// textContent runs them together into "2215x White Iron" - which saved
// recipes ~100x too big. Same line-through markup as the boosted rate above
// it (see parseRate()). Read-only: works on a detached clone. The struck
// amount itself is read separately - it's the one saved (see
// scrapeAssemblerCards()).
const STRUCK_THROUGH = '.line-through, s, del, strike, [style*="line-through"]';
function chipText(chip) {
  if (!chip.querySelector(STRUCK_THROUGH)) return chip.textContent;
  const copy = chip.cloneNode(true);
  for (const el of copy.querySelectorAll(STRUCK_THROUGH)) el.remove();
  return copy.textContent;
}

// "8x White Iron" -> ["White Iron", 8]
function parseResourceChip(text) {
  const match = (text || "").trim().match(/^([\d,.]+)\s*x\s+(.+)$/i);
  if (!match) return null;
  const qty = parseFloat(match[1].replace(/,/g, ""));
  const name = match[2].trim();
  return name && !Number.isNaN(qty) ? [name, qty] : null;
}

// "2/hour" or "7/hr" -> number, anything else -> null. An R&D-boosted card
// shows the base rate struck through in its own element ("5") followed by
// the effective one ("7/hr") - only the latter carries the "/hr" suffix, so
// it's the one that matches. That effective rate is what this player's
// Assembler actually yields per run, so it's the one stored.
function parseRate(text) {
  const match = (text || "").trim().match(/^([\d,.]+)\s*\/\s*(?:hour|hr)$/i);
  return match ? parseFloat(match[1].replace(/,/g, "")) : null;
}

let lastAssemblerSnapshot = null;

function isAssemblyFacilityOpen() {
  for (const h2 of document.querySelectorAll("h2")) {
    if (h2.textContent.trim().startsWith(ASSEMBLER_PANEL_TITLE)) return true;
  }
  return false;
}

// Walks up from a card's "Required Resources" label to the card itself:
// the nearest ancestor that also contains the plan's <h4> name.
function assemblerCardFor(labelEl) {
  let el = labelEl.parentElement;
  while (el && !el.querySelector("h4")) el = el.parentElement;
  return el;
}

function scrapeAssemblerCards() {
  const items = [];
  for (const label of document.querySelectorAll("p")) {
    if (!ASSEMBLER_RESOURCES_LABEL.test(label.textContent.trim())) continue;
    const card = assemblerCardFor(label);
    if (!card) continue;
    const name = card.querySelector("h4").textContent.trim();
    if (!name) continue;

    // The full amounts: during a Global Research boost a chip shows the old
    // amount struck through before the cut one, and the old one is what's
    // saved - the cut is applied when planning (AssemblyPlan.materialCut), so
    // a saved recipe stays right when the boost ends.
    const requirements = {};
    const chipList = label.nextElementSibling;
    for (const chip of chipList ? chipList.children : []) {
      const parsed = parseResourceChip(chipText(chip));
      if (!parsed) continue;
      const struck = chip.querySelector(STRUCK_THROUGH);
      const full = struck ? parseFloat(struck.textContent.replace(/[^\d.]/g, "")) : NaN;
      requirements[parsed[0]] = full > parsed[1] ? full : parsed[1];
    }
    if (Object.keys(requirements).length === 0) continue;

    let ratePerHour = null;
    let captainLevel = null;
    let rdLevel = null;
    // Leaf elements only, so a wrapper's concatenated text ("57/hr(+50%)")
    // never shadows the individual values.
    for (const el of card.querySelectorAll("p, span")) {
      if (el.children.length > 0) continue;
      const text = el.textContent.trim();
      const rate = parseRate(text);
      if (rate !== null && ratePerHour === null) ratePerHour = rate;
      const cap = text.match(/^Req:\s*Captain\s*Lv\s*(\d+)$/i);
      if (cap) captainLevel = parseInt(cap[1], 10);
      const rd = text.match(/^R&D\s*Level\s*(\d+)$/i);
      if (rd) rdLevel = parseInt(rd[1], 10);
    }
    // This screen only lists plans the player has, so an R&D gate shown
    // here is one already researched.
    items.push({ name, requirements, ratePerHour, captainLevel, rdLevel, rdMet: rdLevel !== null });
  }
  return items;
}

// The Assembly Facility's header badge while a Global Research boost is on
// ("Assembler Efficiency" / "-30% materials"), on every tab of the
// Facility, including the Active Assembler Slots tab a player opens anyway to
// collect output: 0.3, or 0 with the Facility open and no badge - the boost
// is over. It gives no end date, so this is how the extension learns it
// started and ended.
let lastAssemblerBoostSnapshot = null;

function assemblerBoost() {
  // The Molecular Assembler Office (the Facility's replacement) puts the
  // boost in a header chip of its own ("chip eff") - read as "-30%".
  const chip = document.querySelector("[data-panel-open] .hdr .chip.eff");
  if (chip) {
    const pct = chip.textContent.match(/(\d+(?:\.\d+)?)\s*%/);
    if (pct) return Number(pct[1]) / 100;
  }
  const label = findLeafText("span, div", "Assembler Efficiency");
  if (!label) return 0;
  const m = label.parentElement.textContent.match(/-\s*(\d+(?:\.\d+)?)\s*%\s*materials/i);
  return m ? Number(m[1]) / 100 : 0;
}

function checkAssemblerBoost() {
  const discount = assemblerBoost();
  if (discount === lastAssemblerBoostSnapshot) return;
  // See checkCorpStore()'s comment for why this is only marked sent once
  // background.js confirms it.
  browser.runtime
    .sendMessage({ type: "fsc-assembler-boost", discount })
    .then(() => { lastAssemblerBoostSnapshot = discount; })
    .catch(noteSendError);
}

function checkAssemblerPlans() {
  if (!isAssemblyFacilityOpen()) {
    reportScreenRead("the Assembly Facility's plans", false, false);
    return;
  }
  checkAssemblerBoost();
  const items = scrapeAssemblerCards();
  // The Facility has other tabs; only its Configure Production list shows plans.
  reportScreenRead("the Assembly Facility's plans", !!findLeafText("h2, h3, h4", "Configure Production"), items.length > 0);
  if (items.length === 0) return;
  const snapshot = JSON.stringify(items);
  if (snapshot === lastAssemblerSnapshot) return;
  // Only marked "sent" once background.js actually confirms it - see
  // checkCorpStore()'s comment for why. Plans rarely change, so a dropped
  // send would never get superseded by a later, different snapshot - the
  // poll loop would just keep matching "already sent" with nothing saved.
  browser.runtime
    .sendMessage({ type: "fsc-assembler-scrape", items })
    .then(() => { lastAssemblerSnapshot = snapshot; })
    .catch(noteSendError);
}

// Galactic Exchange > Assembler Plans (All Plans / Captain Level / R&D
// Unlocked): one grid row per plan - name with its full recipe under it
// ("Iron Ore ×50 · Refined Metal ×60"), base rate ("4/hr"), Captain level
// ("Lv 5" or "—") and R&D level ("R&D Lv 3" or "—"). All Plans lists every
// plan in the game, unlocked or not, so one visit fills in every recipe. The
// rate is the base one, not this player's R&D-boosted rate, so background.js
// only uses it for plans the Assembly Facility hasn't shown yet.
const EXCHANGE_PLAN_COLUMNS = ["Name", "Produces", "Rate", "Cap Lv"];
let lastExchangePlansSnapshot = null;

// The Assembler Plans grid's header row: a CSS grid of <span>s whose text
// includes every EXCHANGE_PLAN_COLUMNS heading. Other Exchange categories
// share the grid but not the Produces/Cap Lv columns.
function exchangePlansHeader() {
  if (!findLeafText("h3", "Galactic Exchange")) return null;
  for (const el of document.querySelectorAll("div.grid")) {
    const headings = Array.from(el.children, (child) => child.textContent.trim());
    if (EXCHANGE_PLAN_COLUMNS.every((h) => headings.includes(h))) return el;
  }
  return null;
}

// "Iron Ore ×50 · Refined Metal ×60" -> { "Iron Ore": 50, "Refined Metal": 60 }
function parseExchangeRecipe(text) {
  const requirements = {};
  for (const part of (text || "").split("·")) {
    const m = part.trim().match(/^(.+?)\s*[×x]\s*([\d,]+)$/);
    if (m) requirements[m[1].trim()] = parseInt(m[2].replace(/,/g, ""), 10);
  }
  return requirements;
}

function scrapeExchangePlans(header) {
  const headings = Array.from(header.children, (child) => child.textContent.trim());
  const col = (name) => headings.indexOf(name);
  const rdCol = headings.findIndex((h) => /^R&D/i.test(h));
  const items = [];
  for (const row of header.parentElement.querySelectorAll("div.grid")) {
    if (row === header || row.children.length !== headings.length) continue;
    const cells = row.children;
    const nameCell = cells[col("Name")];
    const name = nameCell.children[0]?.textContent.trim();
    const requirements = parseExchangeRecipe(nameCell.children[1]?.textContent);
    if (!name || Object.keys(requirements).length === 0) continue;
    const cap = cells[col("Cap Lv")].textContent.trim().match(/^Lv\s*(\d+)$/i);
    const rd = rdCol >= 0 ? cells[rdCol].textContent.trim().match(/^R&D\s*Lv\s*(\d+)$/i) : null;
    items.push({
      name,
      requirements,
      ratePerHour: parseRate(cells[col("Rate")].textContent),
      captainLevel: cap ? parseInt(cap[1], 10) : null,
      rdLevel: rd ? parseInt(rd[1], 10) : null,
    });
  }
  return items;
}

function checkExchangePlans() {
  const header = exchangePlansHeader();
  const items = header ? scrapeExchangePlans(header) : [];
  // An empty category or a search with no matches shows the header alone.
  const empty = !!findLeafText("span", "0 items in category");
  reportScreenRead("the Exchange's Assembler Plans", !!header && !empty, items.length > 0);
  if (items.length === 0) return;
  const snapshot = JSON.stringify(items);
  if (snapshot === lastExchangePlansSnapshot) return;
  // See checkCorpStore()'s comment for why this is only marked sent once
  // background.js confirms it.
  browser.runtime
    .sendMessage({ type: "fsc-exchange-plans-scrape", items })
    .then(() => { lastExchangePlansSnapshot = snapshot; })
    .catch(noteSendError);
}

// Molecular Assembler Office (Promenade > Assembly), which replaced the
// Assembly Facility's Configure Production list: bays on the left, the
// product library on the right - every plan in the game, each with this
// player's own rate ("Hull Frames · 8 an hour · R&D 3", R&D boosts
// included) and, when it can't be made, a locked row tagged "research" or
// "Captain Lv 55". Recipes still come from the Galactic Exchange; this only
// supplies the rates. The header also carries a Global Research boost chip
// while one is on (see assemblerBoost()).
const ASSEMBLER_OFFICE_TITLE = /Molecular Assembler Office$/;
let lastAssemblerOfficeSnapshot = null;

function assemblerOffice() {
  for (const ttl of document.querySelectorAll("[data-panel-open] .ttl")) {
    if (ASSEMBLER_OFFICE_TITLE.test(ttl.textContent.trim())) return ttl.closest("[data-panel-open]");
  }
  return null;
}

// [{name, ratePerHour, locked}] from the product library's rows.
function scrapeAssemblerOffice(panel) {
  const items = [];
  for (const row of panel.querySelectorAll("button.prod")) {
    const name = row.querySelector("b")?.textContent.trim();
    const rate = (row.querySelector(".k")?.textContent || "").trim().match(/^([\d,.]+)\s*an hour\b/i);
    if (!name || !rate) continue;
    items.push({ name, ratePerHour: parseFloat(rate[1].replace(/,/g, "")), locked: row.classList.contains("locked") });
  }
  return items;
}

function checkAssemblerOffice() {
  const panel = assemblerOffice();
  if (!panel) return;
  checkAssemblerBoost();
  const items = scrapeAssemblerOffice(panel);
  // A search or filter matching nothing empties the library too.
  const filtered = !!panel.querySelector('input[type="search"]')?.value;
  reportScreenRead("the Molecular Assembler Office's products", !filtered && !!panel.querySelector(".lib"), items.length > 0);
  if (items.length === 0) return;
  const snapshot = JSON.stringify(items);
  if (snapshot === lastAssemblerOfficeSnapshot) return;
  // See checkCorpStore()'s comment for why this is only marked sent once
  // background.js confirms it.
  browser.runtime
    .sendMessage({ type: "fsc-assembler-rates-scrape", items })
    .then(() => { lastAssemblerOfficeSnapshot = snapshot; })
    .catch(noteSendError);
}

// Vulcan Ordnance Works (Promenade): three bays - Missile Plans and Turret
// Plans (assembler plans: they unlock a round or an emplacement for the
// player's assemblers) and Launcher Blueprints (the launcher itself, made
// with Manufacturing). Each bay lists one row per plan; a clicked row opens
// to its stats ("Produces Sting Missile", "Output rate 5 an hour") and its
// batch recipe ("one cycle makes 5": Material / Needed / Held). Only the
// open row's recipe is shown, so each plan is saved as the player opens it.
// The Launcher Blueprints bay is a blueprint store instead: its rows are
// blueprints (copies owned, class, price) and an open one shows its
// Manufacturing level, uses a copy and bill of materials for one build, so
// it goes through the Blueprint Store's reader and message (see
// scrapeVulcanLaunchers(), called from scrapeBlueprintStore()), filed as
// Blueprints of type "Launchers". Same read-only pattern as the other
// readers: it never clicks a bay or a row itself.
const VULCAN_TITLE = /Ordnance Works$/;
let lastVulcanPlansSnapshot = null;

function vulcanStore() {
  for (const ttl of document.querySelectorAll("[data-panel-open] .hdr .ttl")) {
    // The title's own text, without its "Nanoo · Ethan" <small> line.
    const own = Array.from(ttl.childNodes, (n) => (n.nodeType === Node.TEXT_NODE ? n.textContent : "")).join("").trim();
    if (VULCAN_TITLE.test(own)) return ttl.closest("[data-panel-open]");
  }
  return null;
}

// "1,597" -> 1597, anything else -> NaN.
function parseCount(text) {
  const m = (text || "").trim().match(/^[✓✗×\s]*([\d,]+(?:\.\d+)?)/);
  return m ? parseFloat(m[1].replace(/,/g, "")) : NaN;
}

// The selected bay's name ("Missile Plans", "Launcher Blueprints").
function vulcanBay(panel) {
  return panel.querySelector('.bay[aria-selected="true"] > b')?.textContent.trim() || "";
}

// An open row's stats: { "Produces": "Sting Missile", "Output rate": ... }
function vulcanStats(body) {
  const stats = {};
  for (const row of body.querySelectorAll(".stats > div")) {
    const label = row.querySelector("span")?.textContent.trim();
    const value = row.querySelector("b")?.textContent.trim();
    if (label && value) stats[label] = value;
  }
  return stats;
}

// An open row's recipe: each material's name cell is followed by its Needed
// cell, then Held. A struck-through amount (a Global Research cut) keeps the
// full one, like the Assembly Facility's chips - see scrapeAssemblerCards().
function vulcanRecipe(body) {
  const requirements = {};
  for (const nm of body.querySelectorAll(".rec .nm")) {
    const cell = nm.nextElementSibling;
    if (!cell) continue;
    const struck = cell.querySelector(STRUCK_THROUGH);
    const shown = parseCount(chipText(cell));
    const full = struck ? parseCount(struck.textContent) : NaN;
    const qty = full > shown ? full : shown;
    if (nm.textContent.trim() && qty > 0) requirements[nm.textContent.trim()] = qty;
  }
  return requirements;
}

// The Launcher Blueprints bay in scrapeNewBlueprintStore()'s shape: a list
// entry per row ("Hornet Launcher Blueprint", its "frigate" tag, "Owned × 1"
// copies, "<s>260,000</s>218,400 CR") and the open row as the detail -
// "Manufacturing to build 5 (you 19)", "Builds a copy 2", the bill of
// materials for one build and "Build cost at today's prices" / "Guide value
// (fixed)". null with another bay selected.
function scrapeVulcanLaunchers(panel) {
  if (!/Blueprints$/i.test(vulcanBay(panel))) return null;
  const list = [];
  let detail = null;
  let materialsShown = false;
  for (const item of panel.querySelectorAll(".item")) {
    const row = item.querySelector(".rowv");
    const name = row?.querySelector("b")?.textContent.replace(/\s+/g, " ").trim();
    const pr = row?.querySelector(".price");
    if (!name || !pr) continue;
    const tag = row.querySelector(".tagv")?.textContent.trim() || "";
    const owned = (row.querySelector(".own")?.textContent || "").match(/Owned\s*[×x]\s*(\d+)/i);
    const base = parseInt((pr.querySelector("s")?.textContent || "").replace(/[^\d]/g, ""), 10);
    const price = parseCredits([...pr.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join(""));
    const basePrice = Number.isNaN(base) ? price : base;
    const body = item.querySelector(".open-body");
    const stats = body ? vulcanStats(body) : {};
    // "Fits Frigate" on an open row; the row's tag ("frigate") otherwise.
    const shipClass = stats.Fits || (tag ? tag.charAt(0).toUpperCase() + tag.slice(1).toLowerCase() : null);
    list.push({
      name,
      owned: !!owned,
      copies: owned ? parseInt(owned[1], 10) : 0,
      shipClass,
      classFromUse: false,
      buildLimit: null,
      engReq: null,
      price,
      basePrice,
      // No per-row discount badge: the strip's Social discount, worked out.
      discountPct: price && basePrice ? Math.round((1 - price / basePrice) * 100) : 0,
      storeType: "Launchers",
    });
    if (!body) continue;
    materialsShown = true;
    const requirements = vulcanRecipe(body);
    if (Object.keys(requirements).length === 0) continue;
    const costAfter = (label) => {
      const span = [...body.querySelectorAll(".cost > span")].find((el) => label.test(el.textContent.trim()));
      return span ? parseCredits(span.nextElementSibling?.textContent || "") : null;
    };
    const mfg = (stats["Manufacturing to build"] || "").match(/^(\d+)/);
    const uses = (stats["Builds a copy"] || "").match(/^(\d+)/);
    detail = {
      name,
      requirements,
      buildCost: costAfter(/^Build cost/i),
      guideValue: costAfter(/^Guide value/i),
      mfgSkill: mfg ? parseInt(mfg[1], 10) : null,
      buildLimit: uses ? parseInt(uses[1], 10) : null,
      levelReq: null,
      engReq: null,
      shipValue: null,
    };
  }
  if (list.length === 0) return null;
  return { list, detail, storeName: "Vulcan Ordnance Works", storeCategory: "Manufacturing", storeType: "Launchers", materialsShown, detailStale: false };
}

// [{name, requirements, ratePerHour}] for the open row of a plan bay, or
// null when a row is open but its recipe can't be read.
function scrapeVulcanPlans(panel) {
  const items = [];
  for (const body of panel.querySelectorAll(".item .open-body")) {
    const stats = vulcanStats(body);
    const name = stats.Produces || body.closest(".item").querySelector(".rowv b")?.textContent.trim();
    const requirements = vulcanRecipe(body);
    // One run makes `ratePerHour` units (AssemblyPlan): the output rate, or
    // the batch heading's "one cycle makes 5" without one.
    const rate = (stats["Output rate"] || "").match(/^([\d,.]+)\s*an hour\b/i);
    const makes = (body.querySelector("h4")?.textContent || "").match(/makes\s+([\d,]+)/i);
    const ratePerHour = rate ? parseFloat(rate[1].replace(/,/g, "")) : makes ? parseFloat(makes[1].replace(/,/g, "")) : null;
    if (!name || Object.keys(requirements).length === 0) return null;
    items.push({ name, requirements, ratePerHour });
  }
  return items;
}

function checkVulcanStore() {
  const panel = vulcanStore();
  if (!panel) return;
  // Launcher Blueprints is read by checkBlueprintStore().
  if (!/Plans$/i.test(vulcanBay(panel))) return;
  const items = scrapeVulcanPlans(panel);
  // No row open is fine - there's just nothing to save yet.
  reportScreenRead("Vulcan Ordnance Works' plans", true, items !== null && panel.querySelector(".item") !== null);
  if (!items || items.length === 0) return;
  const snapshot = JSON.stringify(items);
  if (snapshot === lastVulcanPlansSnapshot) return;
  // See checkCorpStore()'s comment for why this is only marked sent once
  // background.js confirms it.
  browser.runtime
    .sendMessage({ type: "fsc-vulcan-plans-scrape", items })
    .then(() => { lastVulcanPlansSnapshot = snapshot; })
    .catch(noteSendError);
}

// R&D Office (Research and Development Office), Research plans tab: a card
// per research plan in the game, researched or not - its name, a pip per
// level (filled once done, part-filled while under way), the Research Skill
// it needs ("Skill 3", or "Needs Research 13" while locked; a maxed plan
// shows its output instead), and a RUNNING flag while a bay is researching
// it. The bay cards on the left give a running plan's progress ("Researching
// level 3 · 13 of 300%"). No recipes here - this is where locked plans come
// from, so the Assembly tab can list them (marked locked) before the
// Assembly Facility ever shows them. Searching or filtering the grid lists
// fewer plans; background.js only updates the ones listed.
const RESEARCH_PANEL_TITLE = "Research and Development Office";
const RESEARCH_PLANS_TAB = /^Research plans\b/;
let lastResearchSnapshot = null;

function researchPanel() {
  for (const ttl of document.querySelectorAll(".ttl")) {
    if (ttl.textContent.trim() === RESEARCH_PANEL_TITLE) return ttl.closest("[data-panel-open]") || ttl.parentElement;
  }
  return null;
}

// True while the Research plans tab (not Global research) is the one shown.
function researchPlansTabOpen(panel) {
  for (const tab of panel.querySelectorAll("button[aria-pressed]")) {
    if (RESEARCH_PLANS_TAB.test(tab.textContent.trim())) return tab.getAttribute("aria-pressed") === "true";
  }
  return false;
}

// { planName: "13/300%" } from the bay cards of plans being researched.
function researchBayProgress(panel) {
  const progress = {};
  for (const bay of panel.querySelectorAll(".bay")) {
    const name = bay.querySelector(".what b")?.textContent.trim();
    const m = (bay.querySelector(".what span")?.textContent || "").match(/(\d+)\s*of\s*(\d+)\s*%/);
    if (name && m) progress[name] = `${m[1]}/${m[2]}%`;
  }
  return progress;
}

function scrapeResearchPlans() {
  const panel = researchPanel();
  if (!panel || !researchPlansTabOpen(panel)) return [];
  const bayProgress = researchBayProgress(panel);
  const plans = [];
  for (const card of panel.querySelectorAll("button.plan")) {
    const name = card.querySelector("b")?.textContent.trim();
    if (!name) continue;
    const line = card.querySelector(".ln")?.textContent || "";
    // "Needs Research 13" on a locked card (its flag repeats it as "SKILL
    // 13"), "Skill 3" on the rest - case matters, so the flag isn't read.
    const skill = line.match(/Needs Research\s*(\d+)/) || line.match(/Skill\s*(\d+)/);
    plans.push({
      name,
      level: card.querySelectorAll(".pips i.on").length,
      skillRequired: skill ? parseInt(skill[1], 10) : null,
      progress: bayProgress[name] ?? null,
      active: !!card.querySelector(".flag.run"),
    });
  }
  return plans;
}

function checkResearchPlans() {
  const plans = scrapeResearchPlans();
  const panel = researchPanel();
  // A search or filter matching nothing empties the grid too - only an
  // unfiltered, empty grid means the screen couldn't be read.
  const filtered = !!panel?.querySelector('input[type="search"]')?.value || /\b0$/.test(panel?.querySelector(".seg button[aria-pressed='true']")?.textContent.trim() || "");
  reportScreenRead("the R&D research plans", plans.length === 0 && !!panel && researchPlansTabOpen(panel) && !filtered, plans.length > 0);
  if (plans.length === 0) return;
  const snapshot = JSON.stringify(plans);
  if (snapshot === lastResearchSnapshot) return;
  // See checkCorpStore()'s comment for why this is only marked sent once
  // background.js confirms it.
  browser.runtime
    .sendMessage({ type: "fsc-research-scrape", plans })
    .then(() => { lastResearchSnapshot = snapshot; })
    .catch(noteSendError);
}

// Blueprint Store (Promenade > Blueprint Store): a list of every blueprint
// the station sells, each card showing name, ship class, build limit and
// an "OWNED (N copies)" badge when the player has it - plus a detail panel
// for whichever card is selected, with its "Resource Requirements" (the
// materials to manufacture one). The list feeds ownership for every
// blueprint; the detail panel feeds the recipe of the one being viewed.
// The Starship Blueprint Store (on planets) is the same layout with a few
// differences: prices in "CR", "OWNED (N)" with no "copies", no build limit
// or Manufacturing Skill on the cards, and a "Level Req" / "Ship Value" /
// "Build Limit: N uses" in the detail panel instead. Auxiliary Systems
// (repairers and shield projectors) is the regular layout under its own title.
// Module stores are titled by manufacturer ("Kriton Blueprints"), so any
// title ending in " Blueprints" counts; their cards say "Builds: N" for the
// build limit and "Eng Lvl N" for the Engineering needed to fit the module.
// Some planet stores are titled by maker only ("Sabre Shield Systems") with
// the " Blueprints" in the subtitle under it ("Mercenur - Shield
// Blueprints"), so that counts too.
const BLUEPRINT_STORE_TITLES = ["Blueprint Store", "Starship Blueprint Store", "Auxiliary Systems"];

function isBlueprintStoreTitle(text) {
  return BLUEPRINT_STORE_TITLES.includes(text) || /\sBlueprints$/.test(text);
}

// The category in the <p> subtitle under a store's title <h3> - "Shield"
// from "Mercenur - Shield Blueprints", "Ship Module" from "... - Ship
// Module Blueprints" - or null when there's no such subtitle.
function storeCategory(h3) {
  const subtitle = h3.nextElementSibling;
  if (!subtitle || subtitle.tagName !== "P") return null;
  const match = subtitle.textContent.trim().match(/(?:^|\s-\s)([^-]*?)\s+Blueprints$/);
  return match ? match[1].trim() : null;
}
let lastBlueprintStoreSnapshot = null;
// "<name>|<status>" of the last recipe notice shown, so the same open
// blueprint isn't announced again when only the store list changes (e.g.
// a price refresh); cleared once no blueprint is open.
let lastRecipeNotice = null;

// The open store's panel, its title ("Starship Blueprint Store"...) and
// subtitle category ("Starship"...), or null - these tell the dashboard
// which store a blueprint came from.
function blueprintStorePanel() {
  for (const h3 of document.querySelectorAll("h3")) {
    // The title <h3> also holds a help button, so match on its own text.
    const title = h3.firstChild ? h3.firstChild.textContent.trim() : "";
    const category = title ? storeCategory(h3) : null;
    if (title && (isBlueprintStoreTitle(title) || category)) {
      return { panel: h3.closest("[data-panel-open]") || h3.parentElement.parentElement.parentElement, title, category };
    }
  }
  return null;
}

// Outermost ancestor still holding only this one <h3> - a list card, the
// detail panel, or the title bar, depending on which <h3> it started from.
function outermostSingleH3(h3, panel) {
  let el = h3;
  while (el.parentElement && el.parentElement !== panel && el.parentElement.querySelectorAll("h3").length === 1) {
    el = el.parentElement;
  }
  return el;
}

function leafTexts(root) {
  const texts = [];
  for (const el of root.querySelectorAll("*")) {
    if (el.children.length === 0 && el.textContent.trim()) texts.push(el.textContent.trim());
  }
  return texts;
}

// "258,000 credits" -> 258000, anything else -> null
function parseCredits(text) {
  const match = (text || "").trim().match(/^([\d,]+)\s*(?:credits|CR)$/i);
  return match ? parseInt(match[1].replace(/,/g, ""), 10) : null;
}

// The store's type filter ("All Module Types" -> "Armor", or "Systems" in
// the Blueprint Store): the type chosen, or null while it's on All. Cards
// don't show their type, so a blueprint's type is only known while the list
// is filtered to one - background.js keeps it once learnt. The class filter
// ("All Classes" -> "Miner") is a separate <select>, told apart by its first
// option.
function storeTypeFilter(panel) {
  for (const select of panel.querySelectorAll("select")) {
    const first = select.options[0] ? select.options[0].textContent.trim() : "";
    if (!/^All\b/i.test(first) || /^All Classes$/i.test(first)) continue;
    return select.selectedIndex > 0 ? select.options[select.selectedIndex].textContent.trim() : null;
  }
  return null;
}

// Whether the store's list is narrowed down: a filter (type or class) off
// All, or text in its search box.
function storeFiltersActive(panel) {
  if ([...panel.querySelectorAll("select")].some((select) => select.selectedIndex > 0)) return true;
  return [...panel.querySelectorAll('input[type="text"], input[type="search"], input:not([type])')].some((input) => input.value.trim() !== "");
}

// The redesigned Blueprint Store (24 Nov 2026 patch, the game's ".fbs"
// window): no <h3>s - the title is the header's .ttl ("Wolf's Blueprint
// Store", under a small "Wolf Industries Orbital · Kelsey" line), and each
// blueprint is a button.row whose meta line carries its class badge (.ct),
// an "Owned × N" chip (.own), its drawer ("Cargo Expanders" - the store
// type, now on every card), "⏱ 15m" and "2 uses" (the build limit); the
// price cell is "<s>30,000</s>25,200 CR<small>−16%</small>".
function newBlueprintStorePanel() {
  for (const ttl of document.querySelectorAll(".fbs[data-panel-open] .hdr .ttl")) {
    const own = [...ttl.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join("").trim();
    if (/Blueprint Store$/i.test(own) || isBlueprintStoreTitle(own)) {
      // Each station prefixes its owner ("Wolf's ..."); the extension groups
      // by store kind, so that's dropped and the old store name kept.
      const title = own.replace(/^.*?['’]s\s+(?=\S*\s*Blueprint Store$)/i, "");
      return { panel: ttl.closest("[data-panel-open]"), title, category: title === "Blueprint Store" ? "Manufacturing" : null };
    }
  }
  return null;
}

// The list's card for the open blueprint. In the Blueprint Store's weapon
// drawers the list says "Gauss Accelerator" but the sheet "Gauss Accelerator
// Blueprint" (Reactors, for one, has the same name on both), so failing an
// exact match that ending is ignored on both sides.
function cardForDetail(list, detailName) {
  const plain = (name) => name.replace(/\s+Blueprint$/i, "").trim().toLowerCase();
  return list.find((card) => card.name === detailName) || list.find((card) => plain(card.name) === plain(detailName)) || null;
}

function scrapeNewBlueprintStore(found) {
  const panel = found.panel;
  const list = [];
  for (const row of panel.querySelectorAll("button.row")) {
    const name = row.querySelector("b")?.textContent.replace(/\s+/g, " ").trim();
    const pr = row.querySelector(".pr");
    if (!name || !pr) continue;
    const meta = [...row.querySelectorAll(".meta > span")];
    const badge = row.querySelector(".meta .ct");
    // "Used in" badges (Asteroids, O.R.S.A, Outpost...) aren't ship classes.
    // The old store called these "Universal" or "Structure"; background.js
    // keeps whichever was saved (classFromUse), new ones default to Universal.
    const classFromUse = !!badge && badge.classList.contains("ct-used");
    const shipClass = badge ? (classFromUse ? "Universal" : badge.textContent.trim()) : null;
    const owned = (row.querySelector(".meta .own")?.textContent || "").match(/Owned\s*[×x]\s*(\d+)/i);
    const uses = meta.map((s) => s.textContent.trim().match(/^(\d+)\s+uses?$/i)).find(Boolean);
    const type = meta.find((s) => !s.classList.contains("ct") && !s.classList.contains("own") && !/^⏱|^\d+\s+uses?$/i.test(s.textContent.trim()));
    const base = parseInt((pr.querySelector("s")?.textContent || "").replace(/[^\d]/g, ""), 10);
    const charged = [...pr.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join("").trim();
    const price = parseCredits(charged);
    const discount = (pr.querySelector("small")?.textContent || "").match(/[−-]\s*(\d+)%/);
    list.push({
      name,
      owned: !!owned,
      copies: owned ? parseInt(owned[1], 10) : 0,
      shipClass,
      classFromUse,
      buildLimit: uses ? parseInt(uses[1], 10) : null,
      engReq: null,
      price,
      basePrice: Number.isNaN(base) ? price : base,
      discountPct: discount ? parseInt(discount[1], 10) : 0,
      storeType: type ? type.textContent.trim() : null,
    });
  }
  // The picked blueprint: its drawing sheet (.sheet4) in the right column,
  // and the bill of materials hinged outside the window (aside.bomsheet) -
  // one .mat card per material, "Need 2,409" being the amount for one build
  // (the cards' totals add up to the sheet's "Build cost at today's prices").
  const sheet = panel.querySelector(".sheet4");
  const bom = panel.querySelector(".bomsheet");
  const materialsShown = !!bom;
  let detail = null;
  const name = (sheet?.querySelector("h3") || bom?.querySelector(".bh b"))?.textContent.replace(/\s+/g, " ").trim();
  if (name && bom) {
    const requirements = {};
    for (const mat of bom.querySelectorAll(".mat")) {
      const itemName = mat.querySelector(".nm")?.textContent.trim();
      const need = mat.querySelector(".need");
      const qty = need ? parseFloat([...need.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join("").replace(/[^\d.]/g, "")) : NaN;
      if (itemName && !Number.isNaN(qty)) requirements[itemName] = qty;
    }
    // "Bill of materials · 5 materials": a card that didn't read leaves the
    // recipe short, so it isn't saved (and the store shows as unreadable).
    const expected = parseInt(((bom.querySelector(".bh small")?.textContent || "").match(/(\d+)\s+materials?/i) || [])[1], 10);
    const complete = Number.isNaN(expected) || Object.keys(requirements).length === expected;
    // "Build cost at today's prices" / "Guide value (fixed)", each with its <b>.
    const totalAfter = (label) => {
      const span = [...bom.querySelectorAll(".tot4 > span")].find((s) => label.test(s.textContent.trim()));
      return span ? parseCredits(span.nextElementSibling?.textContent || "") : null;
    };
    // The sheet's labelled figures: "Skill needed Engineering 4" (to fit
    // it), the title block's "Uses a copy 2", and the "Manufacturing 1 / to
    // build · you 19" fact.
    const skill = [...(sheet?.querySelectorAll(".skill4 span") || [])].map((s) => s.textContent.match(/Engineering\s+(\d+)/i)).find(Boolean);
    const uses = [...(sheet?.querySelectorAll(".tblock > div") || [])].map((d) => d.textContent.trim().match(/^Uses a copy\s*(\d+)/i)).find(Boolean);
    const mfgFact = [...panel.querySelectorAll(".facts4 .fact")].find((f) => /^Manufacturing$/i.test(f.querySelector("small")?.textContent.trim() || "") && /to build/i.test(f.querySelector("i")?.textContent || ""));
    const mfg = parseInt(mfgFact?.querySelector("b")?.textContent.replace(/[^\d]/g, "") || "", 10);
    if (complete) {
      detail = {
        name,
        requirements,
        buildCost: totalAfter(/^Build cost/i),
        guideValue: totalAfter(/^Guide value/i),
        mfgSkill: Number.isNaN(mfg) ? null : mfg,
        buildLimit: uses ? parseInt(uses[1], 10) : null,
        levelReq: null,
        engReq: skill ? parseInt(skill[1], 10) : null,
        shipValue: null,
      };
    }
  }
  // As in the old store: the open blueprint only counts while its row is in
  // the list showing (a filter can hide it with the sheet still open).
  // A picked row still in the list whose name isn't the sheet's is a layout
  // change, not a leftover: not saved, and reported as unreadable.
  const card = detail && cardForDetail(list, detail.name);
  const detailStale = !!detail && !card && !panel.querySelector("button.row[aria-selected='true']");
  if (card) detail.name = card.name;
  else detail = null;
  const filtered = !!panel.querySelector('input[type="search"]')?.value.trim()
    || panel.querySelector(".drw[aria-pressed='true']")?.getAttribute("aria-label") !== "All categories"
    || (panel.querySelector(".seg.fitsec button[aria-pressed='true']")?.textContent.trim() || "All") !== "All";
  if (list.length === 0 && filtered) {
    return { list, detail: null, storeName: found.title, storeCategory: found.category, storeType: null, materialsShown, nothingListed: true };
  }
  return list.length || detail ? { list, detail, storeName: found.title, storeCategory: found.category, storeType: null, materialsShown, detailStale } : null;
}

// The redesigned module stores (5 Dec 2026, first seen as Kriton Blueprints,
// the game's ".kri" window): no list of names any more - a catalogue grid,
// tiers down (Basic ... Sovereign, each row header "Frigate+" / "Eng 1") and
// module types across (column headers Armour, Hull, Shield regen, Cargo,
// Cabins, Thrusters). A cell shows only the art, the bonus ("+50"), a
// rounded price ("1.7M") and "×1" when owned; the picked one (aria-pressed)
// is spelled out in the sheet beside it with its name, figures, materials
// and exact price.
function moduleCatalogueStorePanel() {
  for (const ttl of document.querySelectorAll("[data-panel-open] .hdr .ttl")) {
    const title = ttl.textContent.trim();
    const panel = ttl.closest("[data-panel-open]");
    if (!isBlueprintStoreTitle(title) || !panel.querySelector(".matrix")) continue;
    // "Athos · Tanari · ship module blueprints" -> "Ship Module", the
    // category the old store's subtitle gave.
    const sub = (ttl.parentElement.querySelector(".sub")?.textContent || "").split("·").pop().trim();
    const cat = sub.match(/^(.*?)\s+blueprints$/i);
    const category = cat ? cat[1].replace(/\b\w/g, (c) => c.toUpperCase()) : null;
    return { panel, title, category };
  }
  return null;
}

// A cell's blueprint name is "<tier> <module> Blueprint", the module coming
// from its column (the names the old store listed, e.g. "Basic Armor Plating
// Blueprint"), and its type the old store's filter name, so blueprints saved
// from either layout group together.
const MODULE_COLUMNS = {
  armour: ["Armor Plating", "🛡️ Armor Plating"],
  armor: ["Armor Plating", "🛡️ Armor Plating"],
  hull: ["Hull Reinforcement", "⚓ Hull Reinforcement"],
  "shield regen": ["Shield Regenerator", "⚡ Shield Regenerators"],
  cargo: ["Cargo Bay Extension", "📦 Cargo Bay Extensions"],
  cabins: ["Passenger Cabin", "👥 Passenger Cabins"],
  thrusters: ["Thruster Enhancement", "🏎️ Thruster Enhancements"],
};

function textNodesOf(el) {
  return el ? [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join("").trim() : "";
}

function scrapeModuleCatalogueStore(found) {
  const panel = found.panel;
  const matrix = panel.querySelector(".matrix");
  const columns = [...matrix.querySelectorAll(".colh")].map((c) => c.textContent.trim().toLowerCase());
  const cells = []; // {tier, column, shipClass, engReq, cell}
  let row = null;
  for (const child of matrix.children) {
    if (child.classList.contains("rowh")) {
      const spans = [...child.querySelectorAll("span")].map((s) => s.textContent.trim());
      const eng = spans.map((t) => t.match(/^Eng\s*(\d+)$/i)).find(Boolean);
      const cls = spans.map((t) => t.match(/^([A-Za-z ]+?)\+?$/)).find((m) => m && !/^Eng\b/i.test(m[0]));
      row = { tier: child.querySelector("b")?.textContent.trim(), shipClass: cls ? cls[1].trim() : null, engReq: eng ? parseInt(eng[1], 10) : null, col: 0 };
    } else if (row && child.classList.contains("cell")) {
      if (!child.classList.contains("empty")) cells.push({ tier: row.tier, column: columns[row.col], shipClass: row.shipClass, engReq: row.engReq, cell: child });
      row.col++;
    }
  }

  // The sheet: the picked blueprint in full.
  const sheet = panel.querySelector(".sheet");
  const sheetName = sheet?.querySelector(".shn h3 span")?.textContent.replace(/\s+/g, " ").trim() || null;
  const figure = (label) => [...(sheet?.querySelectorAll(".fg") || [])].find((f) => label.test(f.querySelector(".l")?.textContent.trim() || ""))?.querySelector(".v")?.textContent.trim() || "";
  const man = sheet?.querySelector(".man");
  const materialsShown = !!man;
  const buy = sheet?.querySelector(".buy");
  const exactPrice = parseCredits(textNodesOf(buy?.querySelector(".pr")));
  const exactBase = parseInt((buy?.querySelector(".pr s")?.textContent || "").replace(/[^\d]/g, ""), 10);
  const exactDiscount = (buy?.querySelector(".sub2")?.textContent || "").match(/(\d+)%\s*off/i);
  const usesMatch = (buy?.querySelector(".sub2")?.textContent || "").match(/gives\s+(\d+)\s+builds?/i);

  const picked = cells.find((c) => c.cell.getAttribute("aria-pressed") === "true");
  const nameFor = (c) => {
    const mod = MODULE_COLUMNS[c.column];
    return mod && c.tier ? `${c.tier} ${mod[0]} Blueprint` : null;
  };
  // If the picked cell's worked-out name isn't the sheet's, the columns have
  // changed under us: only the picked one (named by the sheet) is trusted.
  const namesTrusted = !picked || !sheetName || nameFor(picked) === sheetName;

  const list = [];
  for (const c of cells) {
    const isPicked = c === picked;
    const name = isPicked && sheetName ? sheetName : namesTrusted ? nameFor(c) : null;
    if (!name) continue;
    const owned = (c.cell.querySelector(".ownb")?.textContent || "").match(/(\d+)/);
    const entry = {
      name,
      owned: !!owned,
      copies: owned ? parseInt(owned[1], 10) : 0,
      shipClass: c.shipClass,
      buildLimit: isPicked && usesMatch ? parseInt(usesMatch[1], 10) : null,
      engReq: c.engReq,
      storeType: MODULE_COLUMNS[c.column]?.[1] || null,
    };
    // Only the sheet shows the exact price; a cell's "1.7M" is rounded, so
    // the other cells leave the saved price alone (no price fields at all).
    if (isPicked && exactPrice != null) {
      entry.price = exactPrice;
      entry.basePrice = Number.isNaN(exactBase) ? exactPrice : exactBase;
      entry.discountPct = exactDiscount ? parseInt(exactDiscount[1], 10) : 0;
    }
    list.push(entry);
  }

  let detail = null;
  if (sheetName && man && picked) {
    const requirements = {};
    for (const mat of man.querySelectorAll(".mat")) {
      const itemName = mat.querySelector(".nm")?.textContent.trim();
      const qty = parseFloat(textNodesOf(mat.querySelector(".need")).replace(/[^\d.]/g, ""));
      if (itemName && !Number.isNaN(qty)) requirements[itemName] = qty;
    }
    // "Materials · 5 materials": a row that didn't read leaves it short.
    const expected = parseInt(((man.querySelector(".mh .r")?.textContent || "").match(/(\d+)\s+materials?/i) || [])[1], 10);
    const complete = Number.isNaN(expected) || Object.keys(requirements).length === expected;
    const total = (label) => parseCredits([...man.querySelectorAll(".tot > span")].find((s) => label.test(s.textContent.trim()))?.querySelector("b")?.textContent || "");
    const mfg = parseInt((figure(/^Manufacturing to build/i).match(/^(\d+)/) || [])[1], 10);
    const eng = figure(/^Skill to fit/i).match(/Engineering\s+(\d+)/i);
    if (complete) {
      detail = {
        name: sheetName,
        requirements,
        buildCost: total(/^Build cost/i),
        guideValue: total(/^Guide value/i),
        mfgSkill: Number.isNaN(mfg) ? null : mfg,
        buildLimit: usesMatch ? parseInt(usesMatch[1], 10) : null,
        levelReq: null,
        engReq: eng ? parseInt(eng[1], 10) : null,
        shipValue: null,
      };
    }
  }
  return list.length || detail ? { list, detail, storeName: found.title, storeCategory: found.category, storeType: null, materialsShown, detailStale: false } : null;
}

function scrapeBlueprintStore() {
  const vulcan = vulcanStore();
  if (vulcan) return scrapeVulcanLaunchers(vulcan);
  const redesigned = newBlueprintStorePanel();
  if (redesigned) return scrapeNewBlueprintStore(redesigned);
  const catalogue = moduleCatalogueStorePanel();
  if (catalogue) return scrapeModuleCatalogueStore(catalogue);
  const found = blueprintStorePanel();
  if (!found) return null;
  const panel = found.panel;
  const list = [];
  let detail = null;
  for (const h3 of panel.querySelectorAll("h3")) {
    const name = h3.textContent.replace(/\s+/g, " ").trim();
    if (!name || name === found.title || isBlueprintStoreTitle(name)) continue;
    const block = outermostSingleH3(h3, panel);
    const reqHeading = [...block.querySelectorAll("h4")].find((h4) => /^Resource Requirements$/i.test(h4.textContent.trim()));
    if (reqHeading) {
      // Each requirement row's leaves read: name, type, quantity, price.
      const requirements = {};
      for (const row of reqHeading.nextElementSibling ? reqHeading.nextElementSibling.children : []) {
        const [itemName, , qtyText] = leafTexts(row);
        const qty = parseFloat((qtyText || "").replace(/,/g, ""));
        if (itemName && !Number.isNaN(qty)) requirements[itemName] = qty;
      }
      // Leaves read "Build Cost (today's prices):", "225,700 credits", ...
      const detailTexts = leafTexts(block);
      const creditsAfter = (label) => {
        const i = detailTexts.findIndex((t) => label.test(t));
        return i >= 0 ? parseCredits(detailTexts[i + 1]) : null;
      };
      // "Build Limit:" then "2" or "3 uses", "Ship Value" then "205,000"
      const intAfter = (label) => {
        const i = detailTexts.findIndex((t) => label.test(t));
        const n = i >= 0 ? parseInt((detailTexts[i + 1] || "").replace(/,/g, ""), 10) : NaN;
        return Number.isNaN(n) ? null : n;
      };
      detail = {
        name,
        requirements,
        buildCost: creditsAfter(/^Build Cost/i),
        guideValue: creditsAfter(/^Guide value/i),
        mfgSkill: intAfter(/^Manufacturing Skill:?$/i),
        buildLimit: intAfter(/^Build Limit:?$/i),
        levelReq: intAfter(/^Level Req:?$/i),
        // "Engineering Req:" then "Lvl 1 (You: 28)"
        engReq: (() => {
          const i = detailTexts.findIndex((t) => /^Engineering Req:?$/i.test(t));
          const m = i >= 0 ? (detailTexts[i + 1] || "").match(/Lvl\s*(\d+)/i) : null;
          return m ? parseInt(m[1], 10) : null;
        })(),
        shipValue: intAfter(/^Ship Value:?$/i),
      };
      continue;
    }
    const texts = leafTexts(block);
    // A discounted card shows the base price struck through, then the price
    // actually charged; an undiscounted one would show just the one.
    const prices = texts.map(parseCredits).filter((n) => n !== null);
    if (prices.length === 0) continue;
    const limit = texts.map((t) => t.match(/^(?:Build Limit|Builds):\s*(\d+)$/i)).find(Boolean);
    // Sits beside a wrench icon, so it isn't a leaf - read the span itself.
    const eng = [...block.querySelectorAll("span")].map((el) => el.textContent.trim().match(/^Eng Lvl\s*(\d+)$/i)).find(Boolean);
    const owned = texts.map((t) => t.match(/^OWNED \((\d+)/i)).find(Boolean);
    // The small uppercase badge, beside the name or in the card's footer.
    const badge = block.querySelector("span.uppercase");
    const shipClass = badge ? badge.textContent.trim() : null;
    const discount = texts.map((t) => t.match(/^-(\d+)%$/)).find(Boolean);
    list.push({
      name,
      owned: !!owned,
      copies: owned ? parseInt(owned[1], 10) : 0,
      shipClass,
      buildLimit: limit ? parseInt(limit[1], 10) : null,
      engReq: eng ? parseInt(eng[1], 10) : null,
      price: prices.length ? prices[prices.length - 1] : null,
      basePrice: prices.length ? prices[0] : null,
      discountPct: discount ? parseInt(discount[1], 10) : 0,
    });
  }
  // Whether an open blueprint's materials heading is on screen at all, so
  // materials that stop reading are noticed (see blueprintStoreReadOk()).
  const materialsShown = leafTexts(panel).some((t) => /^Resource Requirements$/i.test(t));
  const storeType = storeTypeFilter(panel);
  // Changing a filter doesn't close the open blueprint, so the panel can
  // still show one whose card the new filter has hidden. Its materials only
  // count when it matches a card in the list showing - otherwise it isn't
  // what the player has selected, so it isn't saved or announced.
  const card = detail && cardForDetail(list, detail.name);
  const detailStale = !!detail && !card;
  if (card) detail.name = card.name;
  else detail = null;
  // Filters that match nothing leave the list empty, but the game keeps the
  // last blueprint open beside it - nothing to read, so nothing is saved
  // (that old blueprint isn't re-announced) and it isn't an unreadable store.
  if (list.length === 0 && storeFiltersActive(panel)) {
    return { list, detail: null, storeName: found.title, storeCategory: found.category, storeType, materialsShown, nothingListed: true };
  }
  return list.length || detail ? { list, detail, storeName: found.title, storeCategory: found.category, storeType, materialsShown, detailStale } : null;
}

// Read when its cards were, and - with a blueprint's materials on screen -
// those materials too, unless that blueprint is a leftover from before a
// filter change (detailStale), which is skipped on purpose.
// Vulcan Ordnance Works open on its Launcher Blueprints bay.
function vulcanLauncherBayOpen() {
  const vulcan = vulcanStore();
  return !!vulcan && /Blueprints$/i.test(vulcanBay(vulcan));
}

function blueprintStoreReadOk(scraped) {
  if (scraped && scraped.nothingListed) return true;
  if (!scraped || scraped.list.length === 0) return false;
  return !scraped.materialsShown || scraped.detailStale || (!!scraped.detail && Object.keys(scraped.detail.requirements).length > 0);
}

function checkBlueprintStore() {
  const scraped = scrapeBlueprintStore();
  reportScreenRead("this blueprint store", !!scraped || !!blueprintStorePanel() || !!newBlueprintStorePanel() || !!moduleCatalogueStorePanel() || vulcanLauncherBayOpen(), blueprintStoreReadOk(scraped));
  if (!scraped) {
    lastRecipeNotice = null;
    return;
  }
  // Keeps lastRecipeNotice, so clearing the filter with the same blueprint
  // still open doesn't announce it again.
  if (scraped.nothingListed) return;
  const snapshot = JSON.stringify(scraped);
  if (snapshot === lastBlueprintStoreSnapshot) return;
  // See checkCorpStore()'s comment for why this is only marked sent once
  // background.js confirms it.
  browser.runtime
    .sendMessage({ type: "fsc-blueprint-store-scrape", list: scraped.list, detail: scraped.detail, storeName: scraped.storeName, storeCategory: scraped.storeCategory, storeType: scraped.storeType })
    .then((result) => {
      lastBlueprintStoreSnapshot = snapshot;
      if (!result || !result.blueprint) {
        // A skipped leftover blueprint (detailStale) keeps the memory, so
        // clearing the filter with it still open doesn't announce it again.
        if (!scraped.detail && !scraped.detailStale) lastRecipeNotice = null;
        return;
      }
      const notice = `${result.blueprint}|${result.recipeStatus}`;
      if (notice === lastRecipeNotice) return;
      lastRecipeNotice = notice;
      showToast(RECIPE_NOTICES[result.recipeStatus](result.blueprint));
    })
    .catch(noteSendError);
}

// What the open blueprint's materials turned out to be against what was
// stored - see background.js's handleBlueprintStoreScrape().
const RECIPE_NOTICES = {
  saved: (name) => `${name} Blueprint Saved`,
  updated: (name) => `${name} Blueprint Updated - materials changed`,
  verified: (name) => `${name} Blueprint up to date`,
};

// A short notice at the top of the page, e.g. "Vigilance Blueprint Saved",
// so the player knows the blueprint they're looking at was stored. Its own
// Shadow DOM host keeps the game's CSS off it (and it off the game's); a
// second notice while one is showing replaces it.
const TOAST_MS = 3000;
let toastTimer = null;

function showToast(text, durationMs = TOAST_MS) {
  let host = document.getElementById("fsc-toast-host");
  if (!host) {
    host = document.createElement("div");
    host.id = "fsc-toast-host";
    const shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = `
      :host { all: initial; }
      .fsc-toast {
        position: fixed;
        top: 16px;
        left: 50%;
        z-index: 2147483647;
        transform: translate(-50%, -8px);
        max-width: calc(100vw - 32px);
        padding: 8px 16px;
        background: #0f172a;
        color: #e2e8f0;
        border: 1px solid #22d3ee;
        border-radius: 8px;
        box-shadow: 0 8px 32px rgba(0, 0, 0, 0.5);
        font: 600 13px system-ui, -apple-system, "Segoe UI", sans-serif;
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.2s, transform 0.2s;
      }
      .fsc-toast.fsc-visible {
        opacity: 1;
        transform: translate(-50%, 0);
      }
    `;
    const toast = document.createElement("div");
    toast.className = "fsc-toast";
    shadow.append(style, toast);
    document.documentElement.appendChild(host);
  }
  const toast = host.shadowRoot.querySelector(".fsc-toast");
  toast.textContent = text;
  // Forces a style flush so the fade-in runs even on a freshly made host.
  void toast.offsetWidth;
  toast.classList.add("fsc-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("fsc-visible"), durationMs);
}

// "Can't read this screen" notices. Every reader above finds its screen by
// title text, which a redesign rarely changes, and then reads the contents
// by layout, which it often does. So a screen whose title is on the page
// while nothing could be read from it has most likely been redesigned, and
// the player is told instead of the sync just going quiet. Only after
// UNREADABLE_POLLS polls in a row, so a screen still loading its contents
// doesn't trip it, and only once until that screen closes or reads again.
const UNREADABLE_POLLS = 2;
const UNREADABLE_NOTICE_MS = 8000;
const unreadablePolls = new Map();
const unreadableNoticeShown = new Set();

function reportScreenRead(screen, open, readOk) {
  if (!open || readOk) {
    unreadablePolls.delete(screen);
    unreadableNoticeShown.delete(screen);
    return;
  }
  const polls = (unreadablePolls.get(screen) || 0) + 1;
  unreadablePolls.set(screen, polls);
  if (polls < UNREADABLE_POLLS || unreadableNoticeShown.has(screen)) return;
  unreadableNoticeShown.add(screen);
  console.warn(`[Forged Space Shipping Manifest] ${screen} is open but nothing could be read from it.`);
  showToast(`Shipping Manifest can't read ${screen} - the game may have changed this screen. Your saved data is unchanged.`, UNREADABLE_NOTICE_MS);
}

// A leaf element (no child elements) whose text is exactly `text`.
function findLeafText(selector, text) {
  for (const el of document.querySelectorAll(selector)) {
    if (el.childElementCount === 0 && el.textContent.trim() === text) return el;
  }
  return null;
}

// Skills window (the graduation-cap "Skills" button): Ship skills and
// Captain skills tabs, each a list of rows - a skill name in <b> and its
// level in a .lv span, under group headings. Only the
// Manufacturing and Engineering levels are read, so the Blueprints tab can
// flag blueprints the player can't run (or modules they can't fit) without
// the player typing them in. The Captain
// level comes from the top HUD bar instead ("Captain" over "Level 41"),
// which is always on screen; starship blueprints' "Level Req" is checked
// against it. The same bar gives the ship's Cargo and Ore Hold capacities,
// which set the mining trip size.
const SKILLS_PANEL_TITLE = "Skills";
let lastSkillsSnapshot = null;

// The open Skills window, found by its title - other windows have their own.
function skillsPanel() {
  for (const ttl of document.querySelectorAll("[data-panel-open] .ttl")) {
    if (ttl.textContent.trim() === SKILLS_PANEL_TITLE) return ttl.closest("[data-panel-open]");
  }
  return null;
}

// { skillName: level } from the rows on the Skills window's open tab.
function scrapeSkillRows(panel) {
  const levels = {};
  for (const row of panel ? panel.querySelectorAll("button.row") : []) {
    const name = row.querySelector("b")?.textContent.trim();
    const level = (row.querySelector(".lv")?.textContent || "").trim().match(/^(\d+)$/);
    if (name && level) levels[name] = parseInt(level[1], 10);
  }
  return levels;
}

// The HUD bar's "Cargo 0/150" and, on ships that have one, "Ore Hold
// 0/2000" - label span followed by a "used/capacity" span. Returns the
// capacities ({cargo, oreHold}, oreHold null when the ship has none), or
// null when the HUD isn't on screen, so a hidden HUD never reads as "no
// Ore Hold".
function scrapeShipHolds() {
  const capacityAfter = (label) => {
    for (const span of document.querySelectorAll("span")) {
      if (span.textContent.trim() !== label || !span.nextElementSibling) continue;
      const m = span.nextElementSibling.textContent.trim().match(/^[\d,]+\s*\/\s*([\d,]+)$/);
      if (m) return parseInt(m[1].replace(/,/g, ""), 10);
    }
    return null;
  };
  const cargo = capacityAfter("Cargo");
  if (cargo === null) return null;
  return { cargo, oreHold: capacityAfter("Ore Hold") };
}

function scrapeCaptainLevel() {
  for (const span of document.querySelectorAll("span")) {
    if (span.textContent.trim() !== "Captain" || !span.nextElementSibling) continue;
    const level = span.nextElementSibling.textContent.trim().match(/^Level\s*(\d+)$/i);
    if (level) return parseInt(level[1], 10);
  }
  return null;
}

// overlay-setup.js once loaded (see the import at the bottom): the Manifest
// Setup window, and the session reminder told here when storage and skills
// have been read and when the player is in the game.
let setupWindows = null;

function checkSkills() {
  const panel = skillsPanel();
  const skillLevels = scrapeSkillRows(panel);
  const manufacturing = skillLevels.Manufacturing ?? null;
  const engineering = skillLevels.Engineering ?? null;
  const captain = scrapeCaptainLevel();
  const holds = scrapeShipHolds();
  // Manufacturing and Engineering are on the Ship skills tab only, so the
  // window counts as read when any row on the open tab reads the same way.
  reportScreenRead("the Skills window", !!panel, Object.keys(skillLevels).length > 0);
  if (setupWindows) {
    if (manufacturing !== null || engineering !== null) setupWindows.noteRead("skills");
    // The top bar is only on screen once the player is in the game.
    if (captain !== null || holds !== null) setupWindows.noteInGame();
  }
  if (manufacturing === null && engineering === null && captain === null && holds === null) return;
  const snapshot = JSON.stringify([manufacturing, engineering, captain, holds]);
  if (snapshot === lastSkillsSnapshot) return;
  // See checkCorpStore()'s comment for why this is only marked sent once
  // background.js confirms it.
  browser.runtime
    .sendMessage({ type: "fsc-skills-scrape", manufacturing, engineering, captain, holds })
    .then(() => { lastSkillsSnapshot = snapshot; })
    .catch(noteSendError);
}

// Information Center, redesigned 2026-11: one window (.inf) whose header
// title is "Information Center". The open tab's name is the .hero h3, its
// summary line the .hero .st ("10 of 10 harvester slots used", "0 of 6
// assemblers deployed", "nothing running"), and its contents sit in .vb - a
// table in Table view, or an .empty note when there's nothing to list. The
// Cards view has neither, so it isn't read (returns null) - switch to Table.
function infoCenterTab(name) {
  for (const ttl of document.querySelectorAll("[data-panel-open] .hdr .ttl")) {
    if (ttl.textContent.trim() !== "Information Center") continue;
    const panel = ttl.closest("[data-panel-open]");
    const h3 = panel.querySelector(".hero h3");
    if (!h3 || h3.textContent.trim() !== name) return null;
    const vb = panel.querySelector(".vb");
    const table = vb ? vb.querySelector("table") : null;
    const empty = !table && !!(vb && vb.querySelector(".empty"));
    if (!table && !empty) return null;
    // A search hides rows, and a hidden harvester, assembler or job would be
    // saved as gone - so a filtered tab isn't read at all.
    const search = panel.querySelector(".hero input[type=search]");
    if (search && search.value.trim()) return null;
    const heads = table ? [...table.querySelectorAll("thead th")].map((th) => th.textContent.trim()) : [];
    const rows = table ? [...table.querySelectorAll("tbody tr")] : [];
    const st = panel.querySelector(".hero .st");
    return { panel, table, heads, rows, empty, status: st ? st.textContent.replace(/\s+/g, " ").trim() : "" };
  }
  return null;
}

// A cell's main name: the bold line of a picture + name cell, else its text.
function infoCellName(cell) {
  if (!cell) return "";
  const b = cell.querySelector(".res b, b");
  return (b ? b.textContent : cell.textContent).replace(/\s+/g, " ").trim();
}

function infoColumn(heads, pattern) {
  return heads.findIndex((h) => pattern.test(h));
}

// Information Center > Harvesters (the "Info" button): the registry of the
// player's planetary harvesters - a table row each with its rate ("40
// units/hr", under the type), the resource it's collecting and its status -
// and a footer with the slot limit ("Galaxy Limit: 10/10"). Read so the
// Planets tab's harvester slots fill themselves. Found by the table's
// column headings, and only inside the window that calls itself the
// Harvester Registry, since other Information Center tabs (Mining Drones)
// may use a similar table.
let lastHarvesterSnapshot = null;

function harvesterRegistry() {
  for (const table of document.querySelectorAll("table")) {
    const heads = [...table.querySelectorAll("thead th")].map((th) => th.textContent.trim());
    if (!heads.includes("Type") || !heads.includes("Resource") || !heads.includes("Status")) continue;
    let panel = table.parentElement;
    while (panel && !/Galaxy Limit/i.test(panel.textContent)) panel = panel.parentElement;
    if (!panel || !/Harvester/i.test(panel.textContent)) continue;
    return { table, heads, panel };
  }
  return null;
}

// With no harvesters out there may be no table at all; the footer
// ("Harvester Registry • Galaxy Limit: 0/10") still shows the tab was read.
const HARVESTER_REGISTRY_FOOTER = /Harvester Registry\s*•\s*Galaxy Limit:\s*(\d+)\s*\/\s*(\d+)/i;

function harvesterRegistryFooter() {
  for (const span of document.querySelectorAll("span")) {
    const m = span.textContent.trim().match(HARVESTER_REGISTRY_FOOTER);
    if (m) return { used: parseInt(m[1], 10), limit: parseInt(m[2], 10) };
  }
  return null;
}

// Redesigned tab: a row per harvester with "Extracting" (the resource, or a
// "Not extracting" tag) and "Rate" ("40 / h"); the slot limit is in the
// summary line. read counts rows understood, idle ones included.
function scrapeNewHarvesters(tab) {
  const slots = tab.status.match(/(\d+)\s+of\s+(\d+)\s+harvester slots/i);
  const limit = slots ? parseInt(slots[2], 10) : null;
  const extractCol = infoColumn(tab.heads, /^Extracting$/i);
  const rateCol = infoColumn(tab.heads, /^Rate$/i);
  const harvesters = [];
  let read = 0;
  for (const row of tab.rows) {
    const cells = row.children;
    if (extractCol < 0 || rateCol < 0) break;
    const rate = (cells[rateCol] ? cells[rateCol].textContent.trim() : "").match(/^([\d,.]+)\s*\/\s*h(?:r|our)?$/i);
    const extracting = cells[extractCol];
    if (!rate || !extracting) continue;
    const res = extracting.querySelector(".res");
    if (res) {
      const resource = infoCellName(res);
      if (!resource) continue;
      harvesters.push({ resource, rate: parseFloat(rate[1].replace(/,/g, "")), active: true });
    } else if (!/not extracting|idle/i.test(extracting.textContent)) continue;
    read++;
  }
  return { harvesters, limit, rowCount: tab.rows.length, read };
}

function scrapeHarvesterRegistry() {
  const tab = infoCenterTab("Harvesters");
  if (tab) return scrapeNewHarvesters(tab);
  const found = harvesterRegistry();
  if (!found) {
    const footer = harvesterRegistryFooter();
    if (!footer) return null;
    return { harvesters: [], limit: footer.limit, rowCount: footer.used, read: 0 };
  }
  const typeCol = found.heads.indexOf("Type");
  const resourceCol = found.heads.indexOf("Resource");
  const statusCol = found.heads.indexOf("Status");
  const rows = [...found.table.querySelectorAll("tbody tr")];
  const harvesters = [];
  for (const row of rows) {
    const cells = row.children;
    // Its own line, matched whole - the cell's text runs the harvester's ID
    // straight into it ("...LCJ640 units/hr").
    let rate = null;
    for (const el of cells[typeCol] ? cells[typeCol].querySelectorAll("*") : []) {
      rate = el.textContent.trim().match(/^([\d,.]+)\s*units\s*\/\s*hr$/i);
      if (rate) break;
    }
    // The resource cell's first line is the name; "Pool: N units" follows.
    const resourceEl = cells[resourceCol] ? cells[resourceCol].querySelector("div") : null;
    const resource = resourceEl ? resourceEl.textContent.trim() : "";
    const status = cells[statusCol] ? cells[statusCol].textContent.trim() : "";
    if (!resource || !rate) continue;
    harvesters.push({ resource, rate: parseFloat(rate[1].replace(/,/g, "")), active: /^Active$/i.test(status) });
  }
  const limit = found.panel.textContent.match(/Galaxy Limit:\s*\d+\s*\/\s*(\d+)/i);
  return { harvesters, limit: limit ? parseInt(limit[1], 10) : null, rowCount: rows.length, read: harvesters.length };
}

function checkHarvesters() {
  const scraped = scrapeHarvesterRegistry();
  reportScreenRead("the Harvesters list", !!scraped && scraped.rowCount > 0, !!scraped && scraped.read > 0);
  if (!scraped || (scraped.rowCount > 0 && scraped.read === 0)) return;
  if (setupWindows) setupWindows.noteRead("harvesters");
  const snapshot = JSON.stringify([scraped.harvesters, scraped.limit]);
  if (snapshot === lastHarvesterSnapshot) return;
  // See checkCorpStore()'s comment for why this is only marked sent once
  // background.js confirms it.
  browser.runtime
    .sendMessage({ type: "fsc-harvesters-scrape", harvesters: scraped.harvesters, limit: scraped.limit })
    .then(() => { lastHarvesterSnapshot = snapshot; })
    .catch(noteSendError);
}

// Information Center > Assemblers: the Molecular Assembler Registry - a
// table row per deployed assembler with the "Product" it's making - read so
// the Manifest overlay's "Asm:" counts (settings.assembler_counts) fill
// themselves: how many assemblers are making each product. Found the same
// way as the Harvester Registry above: by the table's column headings, only
// inside the window whose footer reads "Assembler Registry". An idle
// assembler's row has no product (blank or a dash), and with none deployed
// there may be no table at all - the footer ("Deployed: 0/5") still shows
// the tab was read, so both count as read, just with nothing being made.
const ASSEMBLER_REGISTRY_FOOTER = /Assembler Registry\s*•\s*Deployed:\s*(\d+)\s*\/\s*\d+/i;
const IDLE_PRODUCT = /^(?:[-–—]+|none|idle|not set|no product|empty)?$/i;
let lastAssemblerRegistrySnapshot = null;

// The registry footer's "Deployed: N" - null when the footer isn't shown.
function assemblerRegistryDeployed() {
  for (const span of document.querySelectorAll("span")) {
    const m = span.textContent.trim().match(ASSEMBLER_REGISTRY_FOOTER);
    if (m && /^Molecular|^Assembler/i.test(span.textContent.trim())) return parseInt(m[1], 10);
  }
  return null;
}

function assemblerRegistry() {
  for (const table of document.querySelectorAll("table")) {
    const heads = [...table.querySelectorAll("thead th")].map((th) => th.textContent.trim());
    if (!heads.includes("Assembler") || !heads.includes("Product")) continue;
    let panel = table.parentElement;
    while (panel && !/Assembler Registry/i.test(panel.textContent)) panel = panel.parentElement;
    if (!panel) continue;
    return { table, heads };
  }
  return null;
}

// { counts, read, rowCount } - read counts rows understood, idle ones
// included; null when the Assemblers tab isn't open.
// Redesigned tab ("6 of 6 assemblers deployed"): a row per assembler with
// Assembler, Location, Condition, Product (bold name), Recipe, Rate, ...
function scrapeNewAssemblers(tab) {
  const counts = {};
  let read = 0;
  const productCol = infoColumn(tab.heads, /^(Product|Producing|Making|Plan|Output|Assembling)$/i);
  for (const row of tab.rows) {
    if (productCol < 0) break;
    const cell = row.children[productCol];
    if (!cell || !row.children[0] || !row.children[0].textContent.trim()) continue;
    const product = cell.querySelector(".res") ? infoCellName(cell.querySelector(".res")) : cell.textContent.replace(/\s+/g, " ").trim();
    read++;
    if (IDLE_PRODUCT.test(product) || cell.querySelector(".tag") && !cell.querySelector(".res")) continue;
    counts[product] = (counts[product] || 0) + 1;
  }
  return { counts, read, rowCount: tab.rows.length };
}

function scrapeAssemblerRegistry() {
  const tab = infoCenterTab("Assemblers");
  if (tab) return scrapeNewAssemblers(tab);
  const found = assemblerRegistry();
  if (!found) {
    // No table: fine only when the footer says nothing is deployed.
    const deployed = assemblerRegistryDeployed();
    if (deployed === null) return null;
    return { counts: {}, read: 0, rowCount: deployed };
  }
  const productCol = found.heads.indexOf("Product");
  const assemblerCol = found.heads.indexOf("Assembler");
  const rows = [...found.table.querySelectorAll("tbody tr")];
  const counts = {};
  let read = 0;
  for (const row of rows) {
    const cell = row.children[productCol];
    if (!cell || !row.children[assemblerCol]?.textContent.trim()) continue;
    const product = cell.textContent.replace(/\s+/g, " ").trim();
    read++;
    if (IDLE_PRODUCT.test(product)) continue;
    counts[product] = (counts[product] || 0) + 1;
  }
  return { counts, read, rowCount: rows.length };
}

function checkAssemblerRegistry() {
  const scraped = scrapeAssemblerRegistry();
  reportScreenRead("the Assemblers list", !!scraped && scraped.rowCount > 0, !!scraped && scraped.read > 0);
  if (!scraped || (scraped.rowCount > 0 && scraped.read === 0)) return;
  if (setupWindows) setupWindows.noteRead("assemblers");
  const snapshot = JSON.stringify(scraped.counts);
  if (snapshot === lastAssemblerRegistrySnapshot) return;
  // See checkCorpStore()'s comment for why this is only marked sent once
  // background.js confirms it.
  browser.runtime
    .sendMessage({ type: "fsc-assembler-registry-scrape", counts: scraped.counts })
    .then(() => { lastAssemblerRegistrySnapshot = snapshot; })
    .catch(noteSendError);
}

// Information Center > Refining: every refining job not yet collected, at
// every refinery. Its footer reads "Material Processing Monitor - N Active
// Operations"; with no jobs there may be no table at all, so the footer is
// found first and the table (headings Location / Resource / Input Qty)
// looked for inside it. Every row counts, finished or not - the output
// isn't in storage until it's collected, and a collected job leaves the
// list. background.js matches these against the jobs it already knows (see
// handleRefiningJobs()).
let lastRefiningSnapshot = null;

function refiningMonitor() {
  for (const el of document.querySelectorAll("div")) {
    if (el.childElementCount > 0) continue;
    const m = el.textContent.trim().match(/^Material Processing Monitor\s*-\s*(\d+)\s*Active Operations?$/i);
    if (!m) continue;
    let panel = el.parentElement;
    while (panel && !panel.querySelector("table") && !/Information Center/.test(panel.textContent)) panel = panel.parentElement;
    if (!panel) continue;
    return { panel, active: Number(m[1]) };
  }
  return null;
}

// Redesigned tab: a row per job - Resource ("5,000 Gelon": the amount loaded
// and the ore, in one bold line), Location (the refinery, bold), Slot,
// Progress, Time left, Status, Collect - every job not yet collected,
// finished or not. The summary line counts them ("4 refining jobs · next
// finishes in ..."); with none it reads "nothing running" over an .empty
// note. The rows must match that count and all be understood before
// anything is saved - a missing job would otherwise count as collected.
function scrapeNewRefining(tab) {
  const whereCol = infoColumn(tab.heads, /^(Location|Where|Refinery|Station)$/i);
  const oreCol = infoColumn(tab.heads, /^(Resource|Ore|Material)$/i);
  const total = tab.status.match(/(\d+)\s+refining jobs?\b/i);
  const jobs = [];
  for (const row of tab.rows) {
    if (whereCol < 0 || oreCol < 0) break;
    const cells = row.children;
    const refinery = infoCellName(cells[whereCol]);
    const m = infoCellName(cells[oreCol]).match(/^([\d,]+)\s+(.+)$/);
    if (refinery && m) jobs.push({ refinery, ore: m[2], qty: Number(m[1].replace(/,/g, "")) });
  }
  const expected = total ? Number(total[1]) : tab.empty ? 0 : null;
  return {
    jobs, read: jobs.length, rowCount: tab.rows.length,
    complete: expected !== null && jobs.length === expected && tab.rows.length === expected,
  };
}

function scrapeRefining() {
  const tab = infoCenterTab("Refining");
  if (tab) return scrapeNewRefining(tab);
  const found = refiningMonitor();
  if (!found) return null;
  let table = null;
  let heads = [];
  for (const t of found.panel.querySelectorAll("table")) {
    heads = [...t.querySelectorAll("thead th")].map((th) => th.textContent.trim());
    if (heads.includes("Location") && heads.includes("Resource") && heads.includes("Input Qty")) { table = t; break; }
  }
  const rows = table ? [...table.querySelectorAll("tbody tr")] : [];
  const cell = (row, heading) => {
    const td = row.children[heads.indexOf(heading)];
    return td ? td.textContent.trim() : "";
  };
  const jobs = [];
  for (const row of rows) {
    const refinery = cell(row, "Location");
    const ore = cell(row, "Resource");
    const qty = cell(row, "Input Qty").match(/^([\d,]+)$/);
    if (refinery && ore && qty) jobs.push({ refinery, ore, qty: Number(qty[1].replace(/,/g, "")) });
  }
  // The footer's count is every job; a search or a half-drawn table would
  // show fewer rows, and saving that would count the missing jobs collected.
  return { jobs, read: jobs.length, rowCount: rows.length, complete: jobs.length === found.active && rows.length === found.active };
}

function checkRefining() {
  const scraped = scrapeRefining();
  reportScreenRead("the Refining list", !!scraped && scraped.rowCount > 0, !!scraped && scraped.read > 0);
  if (!scraped || !scraped.complete) return;
  if (setupWindows) setupWindows.noteRead("refining");
  const snapshot = JSON.stringify(scraped.jobs);
  if (snapshot === lastRefiningSnapshot) return;
  // See checkCorpStore()'s comment for why this is only marked sent once
  // background.js confirms it.
  browser.runtime
    .sendMessage({ type: "fsc-refining-scrape", jobs: scraped.jobs })
    .then(() => { lastRefiningSnapshot = snapshot; })
    .catch(noteSendError);
}

// Refining Center (a station service): the bays of one refinery at a time
// ("Bays at Cinq Port ..."), each free, running or ready, plus the ores in
// storage down the left. Each time the bays change, that refinery's running
// and ready jobs are sent to background.js, which counts any it hasn't seen
// before - towards the Blueprint/Build the Manifest has open - and treats
// any it knew that are gone as collected (see handleRefiningJobs()).
let lastRefineryBaysSnapshot = null;
let lastRefiningOresSnapshot = null;

function refiningCenter() {
  for (const ttl of document.querySelectorAll(".ttl")) {
    if (ttl.textContent.trim() !== "Refining Center") continue;
    const panel = ttl.closest("[data-panel-open]") || ttl.parentElement.parentElement.parentElement;
    if (panel) return panel;
  }
  return null;
}

function scrapeRefineryBays(panel) {
  let refinery = null;
  for (const el of panel.querySelectorAll(".sect")) {
    const m = el.textContent.replace(/\s+/g, " ").trim().match(/^Bays at (.+?)\s*·/);
    if (m) { refinery = m[1]; break; }
  }
  const jobs = [];
  let bays = 0;
  for (const bay of panel.querySelectorAll(".cruc-grid > div")) {
    const no = bay.querySelector(".no");
    if (!no || !/^BAY\s*\d+$/i.test(no.textContent.trim())) continue;
    bays++;
    if (bay.classList.contains("free")) continue;
    const name = bay.querySelector("b");
    let qty = null;
    for (const span of bay.querySelectorAll("span")) {
      qty = span.textContent.trim().match(/^([\d,]+)\s*ore$/i);
      if (qty) break;
    }
    if (!name || !qty) return null; // a bay we can't read - sending the rest would count it collected
    jobs.push({ refinery, ore: name.textContent.trim(), qty: Number(qty[1].replace(/,/g, "")) });
  }
  if (!refinery || bays === 0) return null;
  return { refinery, jobs };
}

// The left column's ores and how much of each is in storage ("43,161" over
// "143 batches") - saved like a filtered storage read, so only these ores
// are updated. Shows the ore leaving storage the moment a job starts.
function scrapeRefiningOres(panel) {
  const list = panel.querySelector('[role="listbox"][aria-label="Your ores"]');
  if (!list) return [];
  const items = [];
  for (const row of list.querySelectorAll('[role="option"]')) {
    const name = row.querySelector("b");
    const span = row.querySelector("span");
    const qty = span && span.firstChild ? span.firstChild.textContent.trim().match(/^([\d,]+)$/) : null;
    if (name && qty) items.push({ name: name.textContent.trim(), quantity: Number(qty[1].replace(/,/g, "")) });
  }
  return items;
}

function checkRefiningCenter() {
  const panel = refiningCenter();
  if (!panel) return;
  const items = scrapeRefiningOres(panel);
  const oresSnapshot = JSON.stringify(items);
  if (items.length > 0 && oresSnapshot !== lastRefiningOresSnapshot) {
    browser.runtime
      .sendMessage({ type: "fsc-storage-scrape", items, complete: false })
      .then(() => { lastRefiningOresSnapshot = oresSnapshot; })
      .catch(noteSendError);
  }

  const scraped = scrapeRefineryBays(panel);
  reportScreenRead("the Refining Center bays", true, !!scraped);
  if (!scraped) return;
  const snapshot = JSON.stringify(scraped);
  if (snapshot === lastRefineryBaysSnapshot) return;
  // See checkCorpStore()'s comment for why this is only marked sent once
  // background.js confirms it.
  browser.runtime
    .sendMessage({ type: "fsc-refinery-bays", refinery: scraped.refinery, jobs: scraped.jobs })
    .then(() => { lastRefineryBaysSnapshot = snapshot; })
    .catch(noteSendError);
}

// Systems Lexicon: a static reference/help panel ("Quick reference guide
// for Forged Space gameplay"), not live game state - Manufacturing category,
// "Planet Types & Resources" topic. Unlike storage/Corp Store/Assembler
// Plans (all open during normal play, scraped continuously), this is a rare,
// deliberate action - a player has to open Systems Lexicon, pick
// Manufacturing, and click to expand this one topic - so js/tab-planets.js
// has its own hint telling players that's what triggers a sync.
//
// Each topic on this screen is a <button> (its label is the only text node
// inside, since its icon/chevron SVGs carry none) immediately followed, ONLY
// while expanded, by a sibling <div> holding the topic's content - same
// "find by header text, then scope to what follows" approach as
// findIndigoPanel() above, just via a live DOM relationship (nextElementSibling)
// instead of a fixed panel lookup, since Lexicon topics don't have IDs.
// Confirmed via live inspection (not the assumed/fixed gradient/border
// classes every topic row shares, which aren't unique to this one topic).
const LEXICON_PLANET_TOPIC_LABEL = "Planet Types & Resources";
// bg-slate-800/50's "/" needs an attribute-contains selector, not an
// escaped class selector - same reasoning as STORAGE_ROW_SELECTOR/
// INDIGO_ROW_SELECTOR above.
const LEXICON_PLANET_LIST_SELECTOR = 'div[class*="bg-slate-800/50"][class*="space-y-2"]';
const LEXICON_POLL_MS = 2000;

let lastLexiconPlanetsSnapshot = null;

function findExpandedLexiconTopicContent(topicLabel) {
  for (const btn of document.querySelectorAll("button")) {
    if (btn.textContent.trim() !== topicLabel) continue;
    return btn.nextElementSibling || null; // null = this topic exists but isn't expanded right now
  }
  return null; // topic button not found at all (Lexicon closed, or a different category selected)
}

// "Arid worlds with mineral-rich sands. Resources: Cinderstone, Ferric Sand,
// Kethite Glass, Xenocrete Powder." -> description + 4 resource names. NOT
// consistently formatted in-game - some entries omit the "Resources: "
// prefix and/or the trailing period (confirmed live: Gas World and the new
// Toxic entry both do) - split on the first ". " (description/resources
// boundary, which every observed entry has exactly once) rather than
// assuming a fixed prefix/suffix.
function parseLexiconPlanetEntry(nameText, paragraphText) {
  const idx = paragraphText.indexOf(". ");
  if (idx === -1) return null;
  const description = paragraphText.slice(0, idx + 1).trim();
  const resourcesPart = paragraphText.slice(idx + 2).trim().replace(/^Resources:\s*/i, "").replace(/\.$/, "");
  const resources = resourcesPart.split(",").map((s) => s.trim()).filter(Boolean);
  return resources.length > 0 ? { name: nameText.trim(), description, resources } : null;
}

function scrapeLexiconPlanetTypes() {
  const content = findExpandedLexiconTopicContent(LEXICON_PLANET_TOPIC_LABEL);
  if (!content) return [];
  const listEl = content.querySelector(LEXICON_PLANET_LIST_SELECTOR);
  if (!listEl) return [];
  const items = [];
  listEl.querySelectorAll(":scope > div").forEach((row) => {
    const nameEl = row.querySelector("span");
    const descEl = row.querySelector("p");
    if (!nameEl || !descEl) return;
    const parsed = parseLexiconPlanetEntry(nameEl.textContent, descEl.textContent);
    if (parsed) items.push(parsed);
  });
  return items;
}

function checkLexiconPlanets() {
  const items = scrapeLexiconPlanetTypes();
  reportScreenRead("the Lexicon's planet types", items.length === 0 && !!findExpandedLexiconTopicContent(LEXICON_PLANET_TOPIC_LABEL), items.length > 0);
  if (items.length === 0) return;
  const snapshot = JSON.stringify(items);
  if (snapshot === lastLexiconPlanetsSnapshot) return;
  // Only marked "sent" once background.js confirms it - see
  // checkCorpStore()'s comment for why. Matters even more here than for
  // Assembler Plans: this topic is only in the DOM at all while a player
  // has it manually expanded, a rare moment - a dropped send has no
  // guarantee of a timely retry the way a continuously-open screen would get.
  browser.runtime
    .sendMessage({ type: "fsc-lexicon-planets-scrape", planetTypes: items })
    .then(() => { lastLexiconPlanetsSnapshot = snapshot; })
    .catch(noteSendError);
}

const pollIntervalIds = [
  setInterval(checkStorage, STORAGE_POLL_MS),
  setInterval(checkCorpStore, CORP_POLL_MS),
  setInterval(checkAssemblerPlans, ASSEMBLER_POLL_MS),
  setInterval(checkExchangePlans, ASSEMBLER_POLL_MS),
  setInterval(checkAssemblerOffice, ASSEMBLER_POLL_MS),
  setInterval(checkVulcanStore, ASSEMBLER_POLL_MS),
  setInterval(checkResearchPlans, ASSEMBLER_POLL_MS),
  setInterval(checkBlueprintStore, ASSEMBLER_POLL_MS),
  setInterval(checkSkills, ASSEMBLER_POLL_MS),
  setInterval(checkHarvesters, ASSEMBLER_POLL_MS),
  setInterval(checkAssemblerRegistry, ASSEMBLER_POLL_MS),
  setInterval(checkRefining, ASSEMBLER_POLL_MS),
  setInterval(checkRefiningCenter, ASSEMBLER_POLL_MS),
  setInterval(checkLexiconPlanets, LEXICON_POLL_MS),
];

// True once this content script's connection to its own extension has gone
// stale - happens whenever the extension reloads (e.g. clicking "Reload" in
// about:debugging, or Chrome's own extensions page) or is uninstalled,
// while this script is still alive in an already-open tab. Firefox/Chrome
// both leave an already-injected content script running in that case -
// reloading only affects what gets injected into pages loaded AFTER the
// reload - so without detecting this ourselves, the OLD instance's overlay
// and edge handle just sit on the page forever, doing nothing (their
// messages to background.js silently fail), never actually going away.
//
// Deliberately does NOT read runtime.id - confirmed via MDN's own list of
// which runtime.* members are exposed to content scripts at all that id is
// NOT among them (only getURL/sendMessage/connect/onMessage/onConnect/
// getManifest/getFrameId/getDocumentId are), so reading it here would just
// be undefined unconditionally and report "invalid" on every single page
// load, valid or not - which is exactly what happened the first time this
// was written this way, and is why scraping stopped working entirely
// within ~2s of any page load. getURL() IS in that accessible set, and
// throws once this context is actually dead, which is the real signal
// wanted here.
//
// getURL() alone isn't enough on Chrome/Edge: there it keeps working after
// an update cuts this script off (it's worked out locally, never asking the
// extension), so a Chrome tab open across the 4.4.5 store update kept a
// frozen overlay whose dropdown did nothing. Chromium DOES clear
// chrome.runtime.id in that case, so it's checked too - but only when it
// had a value when this script started, so a browser that never exposes it
// to content scripts (the Firefox trap above) never trips it. And any
// message to background.js failing with "Extension context invalidated"
// (noteSendError() below) counts as well.
const startRuntimeId = globalThis.chrome?.runtime?.id;
let contextLost = false;
function isExtensionContextValid() {
  if (contextLost) return false;
  try {
    browser.runtime.getURL("");
  } catch {
    return false;
  }
  if (startRuntimeId && !globalThis.chrome?.runtime?.id) return false;
  return true;
}

// The overlay modules (js/overlay-*.js) run in this same content-script
// world, so they reach this through globalThis from their sendMessage
// .catch()es - a failed send is often the first sign the extension was
// updated, especially right after the player picks something.
function noteSendError(err) {
  if (/context invalidated/i.test(String(err?.message || err))) {
    contextLost = true;
    handleContextLost();
  }
}
globalThis.fscNoteSendError = noteSendError;

// Marks which copy of this script owns the page. Firefox injects the new
// version into tabs that are already open when the extension updates, so
// an old copy that notices it was cut off must leave the new copy's
// overlay alone (both use the same host IDs) and not ask for a reload.
const instanceToken = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
document.documentElement.dataset.fscInstance = instanceToken;

let watchdogIntervalId = null;

// Clears every interval this script started and removes both Shadow DOM
// hosts by their known IDs (see overlay-manifest.js/overlay-blueprint-
// modal.js's ensureHost()/initManifestOverlay()) - this is what actually
// makes the leftover UI disappear on reload, since nothing else ever
// references or cleans up this orphaned script otherwise.
function teardown() {
  for (const id of pollIntervalIds) clearInterval(id);
  if (watchdogIntervalId) clearInterval(watchdogIntervalId);
  document.getElementById("fsc-manifest-overlay-host")?.remove();
  document.getElementById("fsc-blueprint-modal-host")?.remove();
  document.getElementById("fsc-setup-panel-host")?.remove();
  document.getElementById("fsc-toast-host")?.remove();
}

let contextLostHandled = false;
// Cut off from the extension (updated, reloaded, turned off or removed)
// while this tab stayed open. Stops everything, takes the overlay down so
// it can't show a frozen plan, and asks for a page reload, which loads the
// current version (or nothing, if it was removed). Skipped when a newer
// copy has already taken over this page (Firefox, see instanceToken).
function handleContextLost() {
  if (contextLostHandled) return;
  contextLostHandled = true;
  if (document.documentElement.dataset.fscInstance !== instanceToken) {
    for (const id of pollIntervalIds) clearInterval(id);
    if (watchdogIntervalId) clearInterval(watchdogIntervalId);
    return;
  }
  teardown();
  showReloadBanner();
}

// Plain DOM only - nothing from the extension's own files, which this cut-off
// copy can no longer load.
function showReloadBanner() {
  if (document.getElementById("fsc-reload-host")) return;
  const host = document.createElement("div");
  host.id = "fsc-reload-host";
  const shadow = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = `
    :host { all: initial; }
    .fsc-reload {
      position: fixed;
      top: 16px;
      left: 50%;
      z-index: 2147483647;
      transform: translateX(-50%);
      max-width: calc(100vw - 32px);
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 10px 12px 10px 16px;
      background: #0f172a;
      color: #e2e8f0;
      border: 1px solid #22d3ee;
      border-radius: 8px;
      box-shadow: 0 8px 32px rgba(0, 0, 0, 0.5);
      font: 600 13px system-ui, -apple-system, "Segoe UI", sans-serif;
    }
    button {
      font: inherit;
      border-radius: 6px;
      cursor: pointer;
      padding: 4px 12px;
    }
    .fsc-reload-go { background: #22d3ee; color: #0f172a; border: 1px solid #22d3ee; }
    .fsc-reload-go:hover { background: #67e8f9; }
    .fsc-reload-close { background: transparent; color: #94a3b8; border: 1px solid transparent; padding: 4px 8px; }
    .fsc-reload-close:hover { color: #e2e8f0; }
    button:focus-visible { outline: 2px solid #67e8f9; outline-offset: 2px; }
  `;
  const box = document.createElement("div");
  box.className = "fsc-reload";
  box.setAttribute("role", "alert");
  const text = document.createElement("span");
  text.textContent = "Forged Space Shipping Manifest was updated. Reload this page to keep using it.";
  const go = document.createElement("button");
  go.type = "button";
  go.className = "fsc-reload-go";
  go.textContent = "Reload page";
  go.addEventListener("click", () => location.reload());
  const close = document.createElement("button");
  close.type = "button";
  close.className = "fsc-reload-close";
  close.textContent = "✕";
  close.title = "Dismiss";
  close.setAttribute("aria-label", "Dismiss");
  close.addEventListener("click", () => host.remove());
  box.append(text, go, close);
  shadow.append(style, box);
  document.documentElement.appendChild(host);
}

// On its own short interval rather than folded into the scrape polls above,
// so cleanup still happens even on a page with none of the storage/Corp
// Store/Assembler Plans screens open (those three all early-return before
// ever touching browser.runtime otherwise, so they'd never notice).
watchdogIntervalId = setInterval(() => {
  if (!isExtensionContextValid()) handleContextLost();
}, 2000);

// Builds the overlay's Shadow DOM host + the always-visible edge handle
// once, on page load - both start collapsed/hidden, per initManifestOverlay()
// itself. Dynamically imported (see header comment) since this file can't
// use a static top-level import.
import(browser.runtime.getURL("js/overlay-manifest.js")).then((overlay) => {
  if (!isExtensionContextValid()) return; // reloaded/uninstalled mid-import - nothing left to attach to
  overlay.initManifestOverlay();

  // The toolbar icon's own click handler (background.js) can't touch this
  // page's DOM directly - it messages this content script instead, which is
  // what actually owns the overlay's visibility state.
  browser.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === "fsc-toggle-overlay") overlay.toggleManifestOverlay();
  });

  // The "Manifest Setup" checklist window - shown only while setup isn't
  // finished or skipped (see overlay-setup.js). After the overlay, whose
  // drag code it reuses.
  return import(browser.runtime.getURL("js/overlay-setup.js")).then((setup) => {
    if (!isExtensionContextValid()) return;
    setup.initSetupPanel();
    setupWindows = setup;
  });
}).catch((err) => {
  // Without this, a failure here (e.g. a module missing from manifest.json's
  // web_accessible_resources) throws an unhandled rejection that shows up in
  // the console but leaves no trace of what broke on-page - the overlay just
  // silently never appears.
  console.error("Forged Space Shipping Manifest: failed to load the Manifest overlay or the Manifest Setup window.", err);
});
