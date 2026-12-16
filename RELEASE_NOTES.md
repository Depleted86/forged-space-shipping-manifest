# Release Notes

Copy/paste source for each version's AMO submission fields - "Release Notes" (public, shown in the version history) and "Notes for Reviewers" (private, only visible to Mozilla's review team). Not part of the shipped extension - keep out of the packaged zip, same as `chrome-store-listing.md`. New versions get their own section below, newest first.

## 4.4.6 (not yet submitted)

### Release notes (public)

- **"Reload this page" notice after an update.** When the extension updates while the game is open, the Manifest used to keep showing its last plan and stop responding (changing the selection did nothing) until the browser was restarted. It now closes and shows a notice with a Reload button instead.
- **Builds need a name.** New Build asks for one (it can't be blank or match another build), and Rename can no longer clear it. There's no automatic empty "Build 1" anymore: with no builds the list is empty until you make one, and adding a blueprint then asks you to name a build. Old empty unnamed builds are removed.
- **Works with the redesigned Kriton Blueprints store.** The new tier-by-type grid is read again: which module blueprints you own (and how many copies) for all 41, plus the picked one's materials, exact price, build cost, guide value and skills needed.
- **Fixed: weapon blueprints weren't saving their materials.** In the Blueprint Store's Weapons, Mining Weapons and Salvage Weapons drawers, a blueprint's own sheet has "Blueprint" on the end of its name but the list doesn't, so the extension skipped them with no message: new ones stayed at "no materials yet", and ones saved earlier weren't re-checked. Open a blueprint in the store again to save or refresh its materials. If one can't be matched, you now get a notice. Thanks to Enigma for the report.

### Notes for reviewers (private)

Update to 4.4.5. No permission changes; still no network requests.

- **Cut-off detection** (`content.js`): besides the existing `runtime.getURL()` check, the content script now also treats a cleared `chrome.runtime.id` (only if it was set at start) or a `sendMessage` rejection with "Extension context invalidated" as the extension being updated/removed. It then stops its timers, removes its own overlay elements, and shows a small banner (its own Shadow DOM host, plain DOM, no remote content) whose button calls `location.reload()`. A `data-fsc-instance` attribute on `<html>` lets an old copy see that a newer one already took over the tab (Firefox injects into open tabs on update) and leave it alone.
- **Builds** (`js/tab-plan.js`, `js/storage.js`): dashboard-only changes to how builds are named and created. No new page reads.
- **Kriton Blueprints, redesigned** (`content.js`, `scrapeModuleCatalogueStore()`): the module store's new catalogue grid has no names on its cells, so each is named from its row (tier) and column (module type) - e.g. "Basic Armor Plating Blueprint", the names the old layout listed - and checked against the picked blueprint's own name on the sheet beside it. Reads the "×N" owned badge, the row's class and Engineering level, and from the sheet the materials, totals and exact price (`textContent` only). Same existing `fsc-blueprint-store-scrape` message; `background.js` now keeps a saved price when a cell sends none (the grid only shows rounded prices). Read-only - no clicks or page changes.
- **Blueprint Store name match** (`content.js`, `cardForDetail()`): the open blueprint is matched to its list row ignoring a trailing "Blueprint" ("Gauss Accelerator" / "Gauss Accelerator Blueprint"). A picked row that still doesn't match is reported as unreadable instead of being skipped. Same data and message as before.

## 4.4.5 (live on AMO and Chrome Web Store 2026-11-30; in review on Edge Add-ons)

### Release notes (public)

- **Fixed: Refining jobs in the new Information Center.** Info > Refining now reads your running jobs (4.4.4 showed a "couldn't read" notice there): each job's ore, amount and refinery count toward what you're building until you collect it.

### Notes for reviewers (private)

Update to 4.4.4. No permission changes; still no network requests.

- **Information Center > Refining** (`content.js`, `scrapeNewRefining()`): rewritten for the tab's real layout - the amount and ore are read from the Resource cell ("5,000 Gelon") and the refinery from the Location cell (`textContent`), and nothing is saved unless the row count matches the tab's "N refining jobs" summary. Same existing `fsc-refining-scrape` message. Read-only - no clicks or page changes.

## 4.4.4 (live on AMO and Chrome Web Store; Edge submission cancelled 2026-11-30, replaced by 4.4.5)

### Release notes (public)

- **Reads Vulcan Ordnance Works.** Open a row in the Missile Plans or Turret Plans bay and its batch recipe and output rate are saved as an assembler plan, ready to plan alongside your other assembler products.
- **Launcher blueprints from Vulcan Ordnance Works.** The Launcher Blueprints bay is read like the Blueprint Store: every launcher's class, copies owned and price, and for the one you open its materials, build cost, guide value, Manufacturing needed and uses per copy. They're filed under Blueprints as "Launchers".
- **Works with the redesigned Information Center.** The Harvesters, Refining and Assemblers tabs are read again in the new window (use the Table view; while a search is typed nothing is saved, so hidden rows aren't taken as gone).

### Notes for reviewers (private)

Update to 4.4.3. No permission changes; still no network requests.

**New page read:**

- **Vulcan Ordnance Works** (`content.js`, `vulcanStore()` / `scrapeVulcanPlans()` / `scrapeVulcanLaunchers()`): found by the "Vulcan Ordnance Works" title in the open panel's header. Reads the selected bay's name, each row's name, tag, "Owned × N" and price, and the open row's labelled stats and material table (`textContent` / `classList`). Missile and turret plans are sent in a new `fsc-vulcan-plans-scrape` message, saved as assembler plans by `handleVulcanPlansScrape()` in `background.js`. Launcher blueprints use the existing `fsc-blueprint-store-scrape` message. Same read-only `querySelectorAll` / `textContent` pattern - no clicks or page changes.

**Updated page read:**

- **Information Center, redesigned** (`content.js`, `infoCenterTab()` / `scrapeNewHarvesters()` / `scrapeNewRefining()` / `scrapeNewAssemblers()`): found by the "Information Center" title in the open panel's header and the open tab's heading. Reads the tab's summary line and table cells (`textContent`). Sends the existing `fsc-harvesters-scrape`, `fsc-refining-scrape` and `fsc-assembler-registry-scrape` messages; the old layout's readers are kept as a fallback. Read-only - no clicks or page changes.

## 4.4.3 (submitted to AMO, Edge Add-ons and Chrome Web Store 2026-11-24)

### Release notes (public)

- **Works with the game's redesigned Blueprint Store.** Click a blueprint and its materials are saved from the new bill of materials beside the window, along with its build cost, guide value, Manufacturing and Engineering needed and uses per copy, as before. The list reads every blueprint's ownership, class, uses and price.
- **Blueprints are filed by type in one visit.** The new store shows each blueprint's drawer (Weapons, Reactors, Cargo Expanders...), so blueprint lists are grouped by type without filtering the store to each one first.

### Notes for reviewers (private)

Update to 4.4.2. No permission changes; still no network requests.

**Changed page read:**

- **Blueprint Store** (`content.js`, `newBlueprintStorePanel()` / `scrapeNewBlueprintStore()`), rewritten for the game's redesigned store: found by the "... Blueprint Store" title in the open panel's header. Reads each list row's name, class badge, "Owned × N", drawer, "N uses" and price (`textContent` / `classList`), and for the picked blueprint its drawing sheet's labelled figures and the bill of materials' material names, amounts and totals. Same `fsc-blueprint-store-scrape` message as before (each card now also carries its type). Same read-only `querySelectorAll` / `textContent` pattern - no clicks or page changes. The old store's reader stays for stores not yet redesigned. `background.js` stores each card's type and keeps a blueprint's saved class when the new store shows a "used in" label instead of a ship class.

## 4.4.2 (submitted to AMO, Edge Add-ons and Chrome Web Store 2026-11-24; live on all three 2026-11-24)

### Release notes (public)

- **Works with the game's new Molecular Assembler Office** (Promenade → Assembly), which replaced the Assembly Facility's Configure Production list. Open it and your own R&D-boosted rate is read for every product at once from its product list; the Global Research boost is still picked up from its header while one is on. Recipes still come from Galactic Exchange → Assembler Plans.

### Notes for reviewers (private)

Update to 4.4.1. No permission changes; still no network requests.

**New page-read surface, read only while that screen is open:**

- **Molecular Assembler Office** (`content.js`, `assemblerOffice()` / `scrapeAssemblerOffice()`), the game's replacement for the Assembly Facility: found by its "Molecular Assembler Office" title inside the open panel. Reads each product-library row's name, "N an hour" rate and whether it's marked locked (`classList`), and the header's boost chip if present. Saved through a new `fsc-assembler-rates-scrape` message to `background.js` (`handleAssemblerRatesScrape()`), which only updates plan rates. Same read-only `querySelectorAll` / `textContent` pattern - no clicks or page changes.

## 4.4.1 (live on Firefox and Chrome 2026-11-23; never submitted to Edge - Edge goes from 4.4 straight to 4.4.2)

### Release notes (public)

- Fixed: the Info → Assemblers step in Manifest Setup and the Refresh reminder didn't tick when none of your assemblers were making anything (or none were deployed), and your Asm counts weren't reset to idle. Info → Harvesters had the same problem with no harvesters out.

### Notes for reviewers (private)

Update to 4.4. No permission changes; still no network requests. Bug fix only: the Information Center's Assemblers and Harvesters readers (`content.js`, `scrapeAssemblerRegistry()` / `scrapeHarvesterRegistry()`) now also recognise an idle assembler row and an empty tab by its footer text ("Assembler Registry • Deployed: 0/5", "Harvester Registry • Galaxy Limit: 0/10"). Same read-only `querySelectorAll` / `textContent` pattern; same messages as before.

## 4.4 (submitted to AMO, Edge Add-ons and Chrome Web Store 2026-11-15; live on Firefox and Chrome 2026-11-18, Edge 2026-11-22)

### Release notes (public)

- **Every Assembly recipe from the Galactic Exchange.** Open Galactic Exchange → Assembler Plans (All Plans lists all 97) and every plan's full recipe and Captain level are saved, including plans you haven't unlocked yet, so you can plan ahead. The Exchange shows base rates only, so your own R&D-boosted rate is kept wherever the Assembly Facility (Configure Production) has shown it; a plan with only the base rate says so on the Assembly tab and in Plan a Build ("at base rate") until you open it there.
- **Works with the game's new R&D Office and Skills screens.** Open the R&D Office's Research plans tab and each plan's research level, Research Skill needed and progress are read as before; open Skills (Ship skills tab) and your Manufacturing and Engineering levels are read as before.
- **Farm ahead for plans you haven't researched.** An Assembly item whose plan isn't researched yet still lists its materials in the Manifest, so you can farm them now, and shows **Research Lvl N req** (in amber) instead of a time, so it's clear the Assembler can't make it yet.
- **Track what you're working on.** A ☆ button beside the Manifest's Farm: dropdown stars the selected Blueprint or Build Order, and starred ones stay at the top of the list under **★ Tracked**, in both Personal Farm and Corp. Tracked blueprints follow the class filter like the rest of the list (all of them under All classes, only Corvettes under Corvette); tracked Build Orders always show. Click ★ again to untrack it.
- **The Manifest's Complete button is gone.** It cleared the manual batch counts, which the game's refinery screens now keep up to date by themselves; pick another Blueprint or Build Order, or "-- Select --", to move on.
- **Manifest Setup lists more of the game's screens.** New steps:
  - "Load every assembly recipe" (Galactic Exchange → Assembler Plans → All Plans), before the Assembly Facility step, which is now "Load your assembly rates" for your own R&D-boosted rates;
  - "Read your assemblers" (Info → Assemblers) and "Read your refining" (Info → Refining), beside "Read your harvesters" (Info → Harvesters), which now ticks off once that tab is read even if you have no harvesters out.

### Notes for reviewers (private)

Update to 4.3 (live). No permission changes; still no network requests.

**New page-read surface, read only while that screen is open:**

- **Galactic Exchange › Assembler Plans** (`content.js`, `scrapeExchangePlans()`): found by the "Galactic Exchange" heading and a grid header row with the "Name", "Produces", "Rate" and "Cap Lv" columns. Reads each row's plan name, recipe line ("Iron Ore ×50 · ..."), rate, Captain level and R&D level. Saved through a new `fsc-exchange-plans-scrape` message to `background.js` (`handleExchangePlansScrape()`). `querySelectorAll` and `textContent` only, like every other reader - no clicks or page changes.

**Changed page read:**

- **R&D Office** (`content.js`, `scrapeResearchPlans()`), rewritten for the game's redesigned screen: found by its "Research and Development Office" title, read only while its "Research plans" tab is selected (`aria-pressed`). Reads each plan card's name, level pips (`classList`), "Skill N" / "Needs Research N" text and RUNNING flag, and each bay card's "N of M%" progress. Same `fsc-research-scrape` message as before.
- **Skills window** (`content.js`, `skillsPanel()` / `scrapeSkillRows()`), rewritten for the game's redesigned window: found by its "Skills" title inside the open panel. Reads each skill row's name and level number (Manufacturing and Engineering are used). Same `fsc-skills-scrape` message as before; the Captain level and hold sizes are still read from the top bar.

## 4.3 (submitted to AMO, Edge Add-ons and Chrome Web Store 2026-11-11; live on Firefox, Edge and Chrome 2026-11-12)

### Release notes (public)

- **Harvesters fill in by themselves.** Open Info → Harvesters in the game and the Planets tab's harvester slots are set from it: each active harvester's resource and rate, and the slot count from your Galaxy Limit. Harvester times in the Manifest update straight away. You can still set them by hand; the next time you open the Harvesters tab, the game's list takes over again.
- **Assembler counts fill in by themselves.** Open Info → Assemblers in the game and each Assembly item in the Manifest shows **Asm N** - how many of your deployed assemblers are making it - with its time shared between them. An item no assembler is making shows **idle** and **Asm 0**. The count is no longer typed in; until you first open the Assemblers tab it shows **Asm ?** and is timed as one assembler.
- **The "Refresh your data" reminder now lists Info → Harvesters, Info → Assemblers and Info → Refining** alongside Commercial Storage and Skills, ticking each off as you open it. Info → Refining counts the jobs at every refinery, so after that the Refining Center only needs to keep its own refinery up to date.
- **Refining in progress fills in by itself.** Open the Refining Center at any refinery, or Info → Refining for all of them, and every job you haven't collected yet is counted. Each job is counted once: jobs the extension already knows are left alone, new ones are added, and ones that have gone are taken off as collected. Inventory → "Refining In Progress" shows the total.
- **Refining counts toward whatever you're building.** Your refineries are one shared pool: open any Blueprint or Build in the Manifest and each Refined row shows **Active batches: refining / still needed** for that ore, counting every running batch at every refinery - so switching to another build mid-farm keeps the refining already under way. The Refining Center's ore list also updates your ore stock straight away.
- **No more typing refining batches.** The Manifest's Batch box, the Inventory tab's Set/Clear refining controls, Plan a Build's "Batches refining" box and its "Refine Selected…" dialog are gone - the game's own screens fill all of it in.
- **Global Research boosts on Assembly recipes.** Recipes are saved at their full amounts, and while a boost such as "Assembler Efficiency -30% materials" is on, the cut is applied to every recipe when planning - rounded as the game rounds it - with the Manifest marking assembly items **−30%**. The extension notices the boost start and end from the badge in the Assembly Facility's header, on any of its tabs (including the slots screen you open to collect output), so there's no need to reopen Configure Production.
- Fixed: "Shipping Manifest can't read Commercial Storage" no longer pops up on a station's Promenade when deliveries or passengers are turned in automatically.
- Fixed: Assembly recipes with a research-cut cost were saved far too big - the struck-through old amount and the new one were read as one number ("22" and "15" White Iron became 2,215). Open the Assembly Facility once to refresh your saved recipes.

### Notes for reviewers (private)

Update to 4.2 (live). No permission changes: still just `storage` and the single host permission for `https://forgedspace.com/*`. Still no network requests of any kind; all data stays in `browser.storage.local`.

**New page-read surfaces, each read only while that screen is open:**

- **Information Center › Harvesters** (`content.js`, `scrapeHarvesterRegistry()`): found by its table's column headings ("Type", "Resource", "Status") inside the panel whose footer reads "Harvester Registry ... Galaxy Limit". Reads each row's resource name, "N units/hr" rate and status, and the footer's limit. Saved through a new `fsc-harvesters-scrape` message to `background.js`.
- **Information Center › Assemblers** (`content.js`, `scrapeAssemblerRegistry()`): found by its table's "Assembler" and "Product" headings inside the panel whose footer reads "Assembler Registry". Reads each row's product name only, to count assemblers per product. Saved through a new `fsc-assembler-registry-scrape` message.
- **Information Center › Refining** (`content.js`, `scrapeRefining()`): found by its footer text "Material Processing Monitor - N Active Operations", then the table with "Location", "Resource" and "Input Qty" headings in that panel. Reads each row's location, resource name and input amount, and saves only when the row count matches the footer's N. Saved through a new `fsc-refining-scrape` message.
- **Refining Center** (`content.js`, `checkRefiningCenter()`), the station service: found by its "Refining Center" title. Reads the refinery name ("Bays at ..."), each bay's ore name and "N ore" (and whether it's free), and the left-hand ore list (name and storage amount). The bays are sent as a new `fsc-refinery-bays` message whenever they change; the ore list goes through the existing `fsc-storage-scrape` message as a partial update, like a filtered Commercial Storage read. `background.js` (`handleRefiningJobs()`) matches both job lists against the jobs it already has in `browser.storage.local`.

- **Assembly Facility header badge** (`content.js`, `assemblerBoost()`): reads the "Assembler Efficiency" / "-N% materials" badge while the Facility is open, sent as a new `fsc-assembler-boost` message. Configure Production cards are read for their full (struck-through) amounts during a boost.

All of these use `querySelectorAll`, `textContent` and `classList.contains` only (the struck-through amounts are removed from a detached `cloneNode` copy, never the page) - the same read-only pattern as the existing scrapers: no `.click()`, `.dispatchEvent()`, value assignment or other page mutation.

## 4.2 (submitted to AMO, Edge Add-ons and Chrome Web Store 2026-11-07; live on Firefox, Chrome and Edge 2026-11-07)

### Release notes (public)

- **Manifest Setup window.** New players get a small "Manifest Setup" checklist on the game page listing every screen to visit (Commercial Storage, Skills, a Blueprint Store, Assembly Facility...) and each step ticks itself off once the extension has read it. Drag it anywhere, minimise it, or skip it; the dashboard's About tab can show it again. Players updating from an earlier version don't see it unless they ask for it.
- **Clearer blueprint lists.** Every blueprint dropdown (the Manifest overlay, Plan a Build, the Blueprints tab) is now:
  - grouped by store and type ("Blueprints › Systems") - pick a type in a store's filter once and its blueprints are filed under it;
  - sorted by the Manufacturing Skill needed (Captain level for ships);
  - marked 🟢 when you meet the requirement and 🔴 when you don't - Manufacturing Skill for blueprints, Captain level for ships - with "MFG Req needed/yours" or "Captain Lvl Req needed/yours" on hover;
  - marked 👁 when a blueprint has only been seen in a store's list, not opened, so its materials aren't saved yet.
- **Assemblers per item.** Each Assembly item in the Manifest overlay has an "Asm:" box for how many Assemblers you have making it, and its time is shared between them (39 runs on 2 Assemblers shows 20.0h). Plan a Build shows the same times, and the counts travel with Export/Import.
- **Refresh reminder each session.** When you start playing, a small "Refresh your data" window reminds you to open Commercial Storage and Skills, ticks each off as you do, and closes by itself. Turn it off under Settings → Reminders.
- Fixed: Commercial Storage syncing again after the game's 7 November update changed how amounts are shown.
- Fixed: after changing a store's filters, a blueprint is only saved once it's one of the blueprints listed - the previously open one isn't re-saved, and filtering down to nothing no longer warns that the store can't be read.
- The welcome page now takes new players straight to the game.

### Notes for reviewers (private)

Update to 4.1.1 (live). No permission changes: still just `storage` and the single host permission for `https://forgedspace.com/*`. Still no network requests of any kind; all data stays in `browser.storage.local`.

**Worth a direct look:**

- **New in-page windows (`js/overlay-setup.js`, steps in `js/setup-steps.js`).** A setup checklist, and a per-session "Refresh your data" reminder, drawn in their own Shadow DOM host (`#fsc-setup-panel-host`), separate from the game's DOM, like the existing Manifest overlay. The reminder is driven by the same reads `content.js` already does (storage list, Skills window, top bar); it adds no new page reads. It only reads `browser.storage.local`; its text is set via `textContent`. Its "Open … tab" buttons send the existing `fsc-open-dashboard` message, now with an optional tab name, and `background.js` opens `dashboard.html#<tab>`. Both files are added to `web_accessible_resources` so `content.js` can import them like the overlay's other modules.
- **Store type filter (`content.js`, `storeTypeFilter()`).** Reads which option the store's own type `<select>` currently has selected (`selectedIndex` / option `textContent`) to label the listed blueprints' type. Read-only: the extension never changes the filter or any other page element.
- **Assembler counts** are typed into a small text box on each Assembly row of the existing overlay and saved to `settings` via a new `fsc-set-assembler-count` message to `background.js` (same pattern as the Farm/Buy select). Display-only: no page reads or writes.
- **`runtime.onInstalled` with reason "update"** now also hides the setup window for players updating from before 4.2 (a `browser.storage.local` write only).
- **Welcome page** button now navigates its own tab to `https://forgedspace.com/` (a plain link; no API calls).

Everything else - dropdown grouping, sorting and markers, and skipping empty filtered store lists - is UI and logic in the existing dashboard tabs, overlay and content script.

**Re: the "Unsupported /background/service_worker manifest property is ignored by Firefox" warning**, if it appears again: expected and unchanged since v3.1. The Chrome/Edge packages drop `scripts` and `browser_specific_settings`.

## 4.1.1 (submitted to AMO, Edge Add-ons and Chrome Web Store 2026-11-06; Edge and Firefox live 2026-11-06, Chrome live 2026-11-07)

### Release notes (public)

- **Fixed: Commercial Storage stopped syncing.** The game rebuilt its Commercial Storage window, and the extension now reads the new one. Searching or filtering the list still never zeroes out items that are hidden.
- **You're told when a screen can't be read.** If the game changes a screen the extension reads (storage, blueprint stores, Assembly Facility, R&D, Character Skills, Lexicon) so that nothing can be read from it, a short notice says so, instead of the sync silently stopping. Your saved data isn't touched.
- Storage is now read by the labels and text the game shows rather than its styling, so it should survive future restyles.

### Notes for reviewers (private)

Supersedes 4.1 (submitted 2026-11-05, still in review); everything in its notes still applies. No permission changes: still just `storage` and the single host permission for `https://forgedspace.com/*`. Still no network requests of any kind; all data stays in `browser.storage.local`.

**Changes, all in `content.js`:**

- **New Commercial Storage reader (`scrapeStoragePanel()`).** The game replaced its storage window. The new reader finds the list by its `role="listbox"` / `aria-label`, and reads each item's name and "N units" text with `querySelectorAll`, `textContent` and `getAttribute("aria-label")` only. Same read-only pattern as the existing scrapers: no `.click()`, `.dispatchEvent()`, value assignment or other page mutation. The old readers stay as fallbacks.
- **"Can't read this screen" notice (`reportScreenRead()`).** When a screen's title is on the page but nothing could be read from it for two polls, a text notice is shown for 8 seconds. It reuses the existing Shadow DOM notice host (`#fsc-toast-host`) from 4.1, with text set via `textContent`, and logs one `console.warn`.

## 4.1 (submitted to AMO and Edge Add-ons 2026-11-05; Edge approved by 2026-11-06)

### Release notes (public)

- **Move to another browser or PC.** Settings has a new Export to File / Import from File for your blueprints, assembly plans, builds (personal and corp), harvester slots, planet types and ore/buy choices. Importing adds to what's already there. Blueprints that were only seen in a store list get the file's materials. If the file would change your harvester settings or ore/buy choices, you're asked to Allow or Skip first.
- **Blueprint notices.** Viewing a blueprint in a store now shows a short notice: "Blueprint Saved" the first time, "Blueprint Updated - materials changed" if the game's recipe changed, or "Blueprint up to date".
- **More stores are read.** Stores named after their maker, like Sabre Shield Systems, are now recognised from the "... Shield Blueprints" line under their title. Blueprints are grouped by that store category, with a new Shields group, and any new category the game adds gets its own group.
- **Values the game supplies are no longer typed in by hand.** Cargo, Ore Hold and skills show as read from the game. The Blueprints and Assembly tabs are now viewers for what the game recorded (with Delete), and the overlay's blueprint editor is replaced by "Add to Build". A blueprint without materials yet tells you which store to view it in.
- **Harvester slots** are now set on the Planets tab (1-10, the game's maximum), next to the roster they size.
- Fixed: transferring ore on the Ore Hold tab of Commercial Storage now updates trip counts. Changing the ship class filter resets the blueprint picker.
- Chrome and Edge versions are on the way.

### Notes for reviewers (private)

Update to a previously-approved extension (v4.0, submitted 2026-10-31, approved). No permission changes: still just `storage` and the single host permission for `https://forgedspace.com/*`. Still no network requests of any kind; all data stays in `browser.storage.local`.

**Worth a direct look:**

- **Store detection (`content.js`, `blueprintStorePanel()` / `storeCategory()`).** Blueprint stores were recognised by title only. A store is now also recognised by the `<p>` subtitle under its title (e.g. "Mercenur - Shield Blueprints"), because some stores are titled by maker ("Sabre Shield Systems"). The category from that subtitle is stored with each blueprint for grouping. Same read-only pattern as the existing scrapers: `querySelectorAll`/`textContent` only, no `.click()`, `.dispatchEvent()`, value assignment or other page mutation.
- **New in-page notice (`content.js`, `showToast()`).** A short text notice shown for 3 seconds when a blueprint's recipe is saved, updated or confirmed. It lives in its own Shadow DOM host (`#fsc-toast-host`), separate from the game's DOM, like the existing Manifest overlay. Text is set with `textContent`.
- **File export/import (dashboard Settings tab, `js/tab-settings.js`; merge logic in `js/calc-engine.js` `mergeTransferData()`).** Export builds a JSON `Blob` and clicks an `<a download>` - no `downloads` permission. Import reads a user-picked file from `<input type="file">` with `File.text()` and `JSON.parse()`; nothing from it is evaluated or inserted as HTML, only known keys are merged into `browser.storage.local`. The Allow/Skip prompt is a plain dashboard modal.

Also removed: the hand-entry inputs for game-supplied values, the blueprint editor, and the first-launch onboarding (its `dashboardOnboarded` storage key is no longer read or written).

**Re: the "Unsupported /background/service_worker manifest property is ignored by Firefox" warning**, if it appears again: expected and unchanged since v3.1 (`manifest.json` declares both `service_worker` and `scripts` so one manifest works on Chrome/Edge and Firefox). The Chrome/Edge packages from `build.sh` drop `scripts` and `browser_specific_settings`.

## 4.0 (submitted 2026-10-31, approved - confirmed 2026-11-05)

### Release notes (public)

- **Assembly math now works in whole runs.** A plan's rate is the output of one 1-hour run, and its ingredients are used up once per run, so quantities now round up to whole runs. Shared sub-assemblies are rounded once. Totals for large builds are much lower and closer to what the game actually needs.
- **Assembly plans come from the Assembly Facility.** Open Configure Production and the extension reads your plans, including R&D-boosted rates (the old Assembler Plans screen no longer exists in the game).
- **R&D Office support.** Opening Select Research Plan records each plan's research level, progress and status. Items whose plan has no recipe yet now say "Research N required" or "no recipe yet" instead of offering a Farm/Buy choice that did nothing.
- **Every blueprint store is read:** Blueprint Store, Starship Blueprint Store, Auxiliary Systems and the "<Maker> Blueprints" module stores. The extension records ownership, ship class, build limit, price, and for the open blueprint its materials, build cost, guide value, Manufacturing Skill, Captain level and the Engineering needed to fit it.
- **Your skills fill in automatically.** Manufacturing and Engineering come from the Character Skills window and Captain level comes from the HUD. The Blueprints tab flags blueprints your skill or Captain level is too low for.
- **Cargo and Ore Hold sizes are read from the HUD.** Switching ships updates mining trip counts on their own. Ships with an Ore Hold use it for trips.
- **Ship-class filter and store groups** on the Blueprints tab, the Plan a Build picker and the Manifest dropdowns.
- **The Manifest shows what the blueprints cost:** the price of the selected blueprint, or the total for unowned blueprints in a Build Order.
- **Storage sync fix:** using the in-game storage search no longer zeroes out items hidden by the filter, and only Commercial Storage is counted (not Ship Cargo). The Inventory tab has a new "Clear stored inventory" button.
- Builds can be renamed. The Manifest has a "Complete" button and batch counts for each selection. Settings save automatically. ETAs show hours or days instead of both.

### Notes for reviewers (private)

Update to a previously-approved extension (v3.3, approved 2026-08-23). No permission changes: still just `storage` and the single host permission for `https://forgedspace.com/*`. Still no network requests of any kind; all data stays in `browser.storage.local`.

**New page-read surfaces worth a direct look**, all in `content.js` and all using the same read-only pattern as the existing scrapers (`querySelector`/`querySelectorAll`/`textContent` only, with no `.click()`, `.dispatchEvent()`, value assignment, form submission or other page mutation). Each one only reads while that screen is open (the HUD whenever it is on screen):

- Assembly Facility > Configure Production (replaces the old Assembler Plans screen, which the game removed)
- R&D Office > Select Research Plan
- Blueprint stores: Blueprint Store, Starship Blueprint Store, Auxiliary Systems, and module stores titled "<Maker> Blueprints"
- Character Skills window (Manufacturing and Engineering levels)
- The game HUD (Captain level, and the Cargo / Ore Hold maximum capacity)
- Commercial Storage: now limited to the Commercial Storage column, and also reads the search box's text and the "N items" count to tell whether the list is filtered. Nothing is written to the search box.

Everything else (whole-run Assembly math, filters and grouping, the blueprint cost line, build renaming, the Clear inventory button) is UI and logic on the existing Shadow DOM overlay and dashboard tabs.

**Re: the "Unsupported /background/service_worker manifest property is ignored by Firefox" warning**, if it appears again: expected and unchanged since v3.1 (`manifest.json` declares both `service_worker` and `scripts` so one manifest works on Chrome/Edge and Firefox).

## 3.3 (submitted 2026-08-23, approved 2026-08-23 - auto-approved)

### Release notes (public)

- **New "focus" view for the Manifest overlay.** Click any item in the list to zoom in on just that one thing - the panel shrinks down to just the header, a "← All items" link, and that single item, hiding the Farm selector, the Personal Farm/Corp tabs, and the Add Blueprint/Dashboard buttons. A big space-saver if you're playing on a smaller screen and don't want the full list taking up the whole side of your view. Click "← All items" (or the same item again) to go back. Works the same way in both Personal Farm and Corp views.
- The Corp view now has its own Blueprint/Build Order selector, just like Personal Farm already did - pick a corp target directly without needing the dashboard's Corp tab open.
- New "Toxic" planet type added, and future planet types now sync automatically - open the in-game Systems Lexicon, go to Manufacturing, and expand "Planet Types & Resources" to pick up any new ones without waiting for an extension update.
- Fixed a bug where a change made in the Manifest overlay (like switching an Assembly item between Farm and Buy) could get silently reverted if the dashboard happened to save its settings for an unrelated reason while it was open.
- Assembly and Planetary time estimates now show days alongside hours (e.g. "1052.6h (43.9 days)") so long ETAs are easier to read at a glance.
- Mining rows no longer clutter the line with a "(refined: N)" callout - hover the small info icon instead to see how much of that ore is earmarked for refining.
- Redesigned the panel's resize handles for clarity.

### Notes for reviewers (private)

Update to a previously-approved extension (v3.2, approved 2026-08-20, auto-approved). No permission changes - still just `storage` and the single host permission for `https://forgedspace.com/*`.

**The one new thing worth a direct look:** `content.js` now also reads the in-game "Systems Lexicon" reference panel (a static help/reference screen, Manufacturing category, "Planet Types & Resources" topic) when a player has that specific topic expanded, so new planet types can be picked up without an extension update instead of being hardcoded. Same read-only pattern as every other scraper already in this extension (storage screen, Corp Store, Assembler Plans) - `querySelectorAll`/`textContent` only, no `.click()`/`.dispatchEvent()`/form submission/page mutation of any kind. This only ever activates while that one specific reference topic is manually expanded by the player; it doesn't run continuously against arbitrary page content.

Everything else this release (the Manifest overlay's new focus view, the Corp Blueprint/Build Order selector, the settings-sync bugfix, the hours/days formatting change, the resize-handle icon) is UI/logic added on top of the same existing Shadow DOM overlay and dashboard tabs from prior versions - no new permissions, no new network surface, no new page-DOM access beyond the Systems Lexicon read described above.

**Re: the "Unsupported /background/service_worker manifest property is ignored by Firefox" warning**, if it appears again - expected and unchanged since v3.1 (this extension's `manifest.json` intentionally declares both `service_worker` and `scripts` in its `background` block so one manifest works across Chrome/Edge and Firefox).

## 3.2 (submitted 2026-08-20, approved 2026-08-20 - auto-approved, no manual review wait)

### Release notes (public)

- **Replaced the separate floating "To Mine" window with an in-page Manifest overlay.** Instead of opening its own browser window (which could only stay on top of the game if your OS window manager happened to allow it), the Manifest now renders directly on the game page itself via an always-visible edge handle - guaranteed to sit above the game on every platform, no window-juggling required.
- The Manifest overlay's dropdown now lets you pick a single Blueprint directly, not just a saved Build Order - handy for a quick one-off farm without setting up a full build first.
- Each Blueprint/Build Order remembers its own source-ore choice per material - pick which ore to mine for a refined material right in the Refined section, remembered separately for each one.
- Assembly items now have a Farm/Buy toggle: Farm shows the ore and item breakdown needed to make it yourself; Buy shows just the quantity to acquire directly.
- Added a "quick add" Blueprint entry, reachable right from the in-game overlay without switching to the dashboard tab.
- Added a manual refresh button on the overlay for when you change something on the dashboard (like cargo capacity) that the overlay hasn't picked up yet.
- Added support for ships with a separate Ore Hold - a new Settings toggle lets mining trip counts use your Ore Hold capacity instead of your general cargo capacity.
- First-time users now land on the Settings tab with a short prompt to fill in their ship's numbers before anything else.
- Renamed "Recipe" to "Blueprint" throughout, to match the game's own terminology.
- Fixed a spacing bug where item quantities in the quick "Add Blueprint" list didn't line up when item names were different lengths.

### Notes for reviewers (private)

Update to a previously-approved extension (v3.1, approved 2026-08-15). No permission changes - still just `storage` and the single host permission for `https://forgedspace.com/*`.

**The most significant change to review:** v3.1 showed its "Manifest" (mining to-do list) in a separate `browser.windows.create({type:"popup"})` window. That approach relied on OS/window-manager "always on top" behavior that isn't a real WebExtension capability, so it only worked reliably on some platforms. v3.2 replaces it with an **in-page overlay**, rendered by `content.js` into its own open-mode Shadow DOM host (`host.attachShadow({mode:"open"})`) appended to `document.documentElement`. This is new DOM-injection surface that wasn't in the version you last reviewed, so it's worth double-checking directly:

- The overlay only ever reads from and writes to its own Shadow DOM subtree - it never queries, reads, or modifies the game page's own DOM. `content.js`'s actual page-reading code (`scrapeStorageRows()`, `scrapeCorpStoreRows()`, `scrapeAssemblerRows()`) is unchanged from v3.1 and still only uses `querySelectorAll`/`querySelector`/`.textContent` - no `.click()`, `.dispatchEvent()`, `.value =`, or form submission anywhere in the extension.
- Still zero network requests of any kind; everything is `browser.storage.local`, scoped to the user's own browser.
- The overlay is togglable via the toolbar icon or a small always-visible edge-tab handle on the page; both just flip a CSS class on the Shadow DOM host, nothing more.

Everything else this release (Blueprint/Build Order picker, per-material ore choices, Farm/Buy toggle, Ore Hold setting, first-launch onboarding) is UI/logic added on top of that same overlay and the existing dashboard tabs - no new permissions, no new network surface, no new page-DOM access.

**Re: the "Unsupported /background/service_worker manifest property is ignored by Firefox" warning**, if it appears again - expected and unchanged from v3.1 (passed with 0 errors, this same warning). `manifest.json`'s `background` block intentionally declares both `service_worker` (Chrome/Edge) and `scripts` (Firefox) so one manifest works cross-browser.

## 3.1 (approved 2026-08-15)

No notes preserved from this submission - written retroactively for 3.2. If revisiting, see the AMO listing's own "Review History" for the original validation output (0 errors, 1 warning - the same `background.service_worker` warning referenced above).
