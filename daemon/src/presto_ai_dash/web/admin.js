"use strict";
(() => {
  const element = (id) => document.getElementById(id);
  const TABS = ["services", "status", "settings"];
  // The URL of each tab. The hash is what a link points at.
  const TAB_HASHES = { services: "#services", status: "#status", settings: "#settings" };
  const STORAGE_KEY = "presto-ai-dash.tab";
  let csrfToken = "", unlocked = false, catalog = [], sources = [], editing = null;
  // Whether the machine running the daemon has Codex. A container or a server
  // usually does not; those accounts report through the remote collector.
  let codexHere = true;
  function noCodexNote() {
    const note = el("p", "note", "Codex is not installed on the machine running the daemon, so it cannot "
      + "sign in here. Run Codex on a computer that has it and send its readings with the remote "
      + "collector. ");
    const link = remoteSettingsLink();
    // The editor sits over the page: leave it so the Settings tab is in view.
    link.addEventListener("click", () => { if (!element("editor-modal").hidden && !busy) closeEditor(); });
    note.append(link);
    return note;
  }
  function noClaudeNote() {
    const note = el("p", "note", "The daemon runs where there is no Claude Code to set up (a container "
      + "has none). Run Claude Code on your own computer and send its quota with the remote collector. ");
    const link = remoteSettingsLink();
    link.addEventListener("click", () => { if (!element("editor-modal").hidden && !busy) closeEditor(); });
    note.append(link);
    return note;
  }
  let busy = false;
  let dragging = null;
  let ingestState = null, tokenReveal = null, displayState = null, demoState = null;
  // What the Set up a Presto section may offer for this daemon build.
  let setupState = null, setupPrepared = null;
  let demoReadVersion = 0;
  let alertsState = null;
  // The master switch: alerts on or off for every service. It is kept apart
  // from the form, so a background refresh never rewrites what the reader
  // is typing.
  let masterOn = true;
  // What the master switch was the last time the page was drawn, so a change
  // of it can repaint the account cards at once.
  let lastMasterOn = null;
  // One service's own alert settings, by service id, and the values the
  // reader has typed but not saved yet. Both survive the ten-second refresh.
  const serviceAlertStates = new Map();
  const serviceAlertDrafts = new Map();
  const serviceAlertLoading = new Set();
  let statusState = null, configState = null;
  let activeTab = "services";
  // Which account cards are open. Kept across the ten-second refresh, so the
  // list does not collapse under the reader.
  const expanded = new Set();

  // -- help links ------------------------------------------------------------

  // The documentation site. One base URL and one map: every help link is
  // built from these two, so there is nowhere else to change a link and no
  // URL anywhere else in the page.
  const DOCS_BASE = "https://presto-dash.com/docs/";
  const HELP = {
    "provider-guides": {page: "getting-started/add-the-first-source.md", anchor: "each-source-has-its-own-guide"},
    "troubleshooting": {page: "troubleshooting/stale-readings.md", anchor: "where-to-look-first"},
    "tab-services": {page: "guides/admin-page.md", anchor: "services"},
    "tab-status": {page: "guides/admin-page.md", anchor: "status"},
    "tab-settings": {page: "guides/admin-page.md", anchor: "settings"},
    "services": {page: "guides/admin-page.md", anchor: "adding-and-editing-an-account"},
    "add-source": {page: "guides/admin-page.md", anchor: "adding-and-editing-an-account"},
    "account": {page: "guides/admin-page.md", anchor: "the-accounts-own-actions"},
    "status": {page: "guides/admin-page.md", anchor: "status"},
    "settings-panel": {page: "guides/admin-page.md", anchor: "settings"},
    "home-display": {page: "guides/home-display.md", anchor: "the-setting"},
    "set-up-presto": {page: "getting-started/set-up-the-presto.md", anchor: "the-guided-setup"},
    "device-usb-update": {page: "getting-started/set-up-the-presto.md", anchor: "a-note-on-updates"},
    "device-usb-problems": {page: "getting-started/set-up-the-presto.md", anchor: "if-something-goes-wrong"},
    "remote-reports": {page: "concepts/remote-reports.md", anchor: "turning-it-on"},
    "demo-mode": {page: "guides/admin-page.md", anchor: "demo-mode"},
    "remote-token": {page: "guides/remote-collectors.md", anchor: "rotating-and-revoking"},
    "collector-update": {page: "guides/remote-collectors.md", anchor: "keeping-it-up-to-date"},
    "alerts": {page: "guides/alerts-and-the-bell.md", anchor: "the-settings-behind-it"},
    "alert-thresholds": {page: "concepts/alerts.md", anchor: "what-raises-an-alert"},
    "alert-sound": {page: "concepts/alerts.md", anchor: "the-sound"},
    "alert-mute": {page: "concepts/alerts.md", anchor: "the-mute-that-expires"},
    "effective-config": {page: "reference/configuration.md", anchor: "where-each-value-comes-from"},
    "about": {page: "getting-started/what-it-does.md", anchor: "what-presto-ai-dash-does"},
    "claude-export": {page: "guides/claude.md", anchor: "the-terminal-status-line"},
    "source-claude": {page: "guides/claude.md", anchor: "the-terminal-status-line"},
    "source-codex": {page: "guides/codex.md", anchor: "set-it-up"},
    "source-opencode-go": {page: "guides/opencode-go.md", anchor: "what-key-to-use"},
    "source-ollama-cloud": {page: "guides/ollama-cloud.md", anchor: "a-warning-about-the-key"},
    "source-ollama": {page: "guides/ollama.md", anchor: "set-it-up"},
    "source-litellm": {page: "guides/litellm.md", anchor: "set-it-up"},
  };

  function helpLink(key, label) {
    // A plain anchor: it works with JavaScript, with the keyboard and with
    // a middle click. Nothing identifying goes into the URL - no query
    // string, no install id, no host, no token, no account - and the page's
    // own address is never sent as a Referer.
    const entry = HELP[key];
    if (!entry) return null;
    const link = document.createElement("a");
    link.className = "help-link";
    link.href = DOCS_BASE + entry.page.replace(/\.md$/, "/") + "#" + entry.anchor;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.referrerPolicy = "no-referrer";
    link.textContent = label;
    link.setAttribute("aria-label", "Help: " + label);
    link.title = "Help: " + label;
    return link;
  }

  function mountHelp() {
    // Every placeholder in the page gets its link. The parts the page
    // builds itself call helpLink directly.
    for (const slot of document.querySelectorAll("[data-help]")) {
      const label = slot.dataset.helpLabel || slot.dataset.help;
      const link = helpLink(slot.dataset.help, label);
      if (link) slot.append(link);
    }
  }

  function updateHelp(tab) {
    const label = tab[0].toUpperCase() + tab.slice(1) + " help";
    element("current-tab-help").replaceChildren(helpLink("tab-" + tab, label));
    element("header-help").open = false;
  }

  // Native disclosure and plain links keep keyboard interaction familiar.
  document.addEventListener("click", (event) => {
    const help = element("header-help");
    if (!help.contains(event.target) || event.target.closest("a")) help.open = false;
  });
  document.addEventListener("keydown", (event) => {
    const help = element("header-help");
    if (event.key === "Escape" && help.open) {
      help.open = false;
      help.querySelector("summary").focus();
      event.preventDefault();
    }
  });
  document.addEventListener("focusin", (event) => {
    const help = element("header-help");
    if (!help.contains(event.target)) help.open = false;
  });

  // -- small helpers --------------------------------------------------------

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }
  function message(text, error = false) {
    element("message").textContent = text;
    element("message").classList.toggle("error", error);
  }
  function ageText(value) {
    if (!value) return null;
    const moment = Date.parse(value);
    if (Number.isNaN(moment)) return null;
    const seconds = Math.max(0, Math.round((Date.now() - moment) / 1000));
    if (seconds < 60) return seconds + "s";
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return minutes + "m";
    const hours = Math.floor(minutes / 60);
    if (hours < 48) return hours + "h";
    return Math.floor(hours / 24) + "d";
  }
  function whenText(value) {
    if (!value) return "never";
    const moment = Date.parse(value);
    if (Number.isNaN(moment)) return "unknown";
    return new Date(moment).toLocaleString();
  }
  function agoText(value) {
    const age = ageText(value);
    return age ? age + " ago" : "unknown";
  }
  function chip(text, className) {
    return el("span", "chip " + (className || ""), text);
  }
  function buildTable(headers, rows) {
    const table = el("table", "grid compact");
    const head = el("thead");
    const headRow = el("tr");
    for (const header of headers) headRow.append(el("th", "", header));
    head.append(headRow);
    const body = el("tbody");
    for (const row of rows) {
      const line = el("tr");
      for (const cell of row) {
        const td = el("td");
        if (cell instanceof Node) td.append(cell); else td.textContent = String(cell);
        line.append(td);
      }
      body.append(line);
    }
    table.append(head, body);
    // A wide table scrolls inside its own box, so the page never widens.
    const wrapper = el("div", "table-wrap");
    wrapper.append(table);
    return wrapper;
  }

  // -- the clients of the status tab ----------------------------------------

  // A missing value is a dash, never the word "undefined".
  const NO_VALUE = "—";

  function diagWithUnit(diag, key, unit) {
    if (!diag) return NO_VALUE;
    const value = diag[key];
    if (value === undefined || value === null || value === "") return NO_VALUE;
    return String(value) + " " + unit;
  }

  function diagUptime(seconds) {
    const total = Number(seconds);
    if (!isFinite(total) || total < 0) return NO_VALUE;
    const days = Math.floor(total / 86400);
    const hours = Math.floor((total % 86400) / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    if (days) return days + "d " + hours + "h";
    if (hours) return hours + "h " + minutes + "m";
    return minutes + "m";
  }

  // Which clients' failure lists are open, so the page's own refresh does not close them.
  const openFailures = new Set();

  function failureWhat(event) {
    const what = [event.err, event.st ? "(" + event.st + ")" : ""].filter(Boolean).join(" ");
    return what || "a failed fetch";
  }

  function failureDetail(client, columns) {
    const row = el("tr", "failure-detail");
    const cell = el("td");
    cell.colSpan = columns;
    const list = el("ul", "failure-list");
    // An older daemon sends no events at all: that is "none recorded", not an error.
    for (const event of (client.events || []).slice().reverse()) {
      list.append(el("li", "", whenText(event.at) + " \u2014 " + event.count
        + (event.count === 1 ? " failure: " : " failures: ") + failureWhat(event)
        + (event.first ? " (before the daemon first saw this device)" : "")));
    }
    cell.append(list, el("p", "note",
      "Each time is when the daemon heard about the failures, not when they happened: a device "
      + "that cannot reach the daemon cannot say so at the time."));
    row.append(cell);
    row.hidden = !openFailures.has(client.name + "|" + client.address);
    return row;
  }

  function failureCell(client, detail) {
    const count = (client.diag || {}).n;
    const cell = el("td");
    if (count === undefined || count === null) {
      cell.textContent = NO_VALUE;
      return cell;
    }
    const events = client.events || [];
    if (!events.length) {
      cell.textContent = String(count);
      return cell;
    }
    const key = client.name + "|" + client.address;
    const button = el("button", "linklike", String(count));
    button.type = "button";
    button.title = "Show when the daemon heard about these failures";
    button.setAttribute("aria-expanded", String(!detail.hidden));
    button.addEventListener("click", () => {
      detail.hidden = !detail.hidden;
      if (detail.hidden) openFailures.delete(key); else openFailures.add(key);
      button.setAttribute("aria-expanded", String(!detail.hidden));
    });
    cell.append(button, el("span", "note", " \u00b7 last " + agoText(events[events.length - 1].at)));
    return cell;
  }

  // The daemon's own Presto preview polls it as "psl" over loopback, so the
  // address says nothing a browser can open. The link is built from the host the
  // admin page was opened on and the port the daemon reports, never from client
  // data. The preview listens on the daemon computer's loopback by default, so
  // it opens only from a browser on that computer.
  function previewLink(client) {
    const preview = statusState && statusState.preview;
    if (!preview || client.name !== "psl" || !Number.isInteger(preview.port)) return null;
    const link = el("a", "", client.address);
    link.href = window.location.protocol + "//" + window.location.hostname + ":" + preview.port + "/";
    link.target = "_blank"; link.rel = "noopener noreferrer";
    link.title = "Open the Presto preview (only reachable from the computer running the daemon)";
    return link;
  }
  function buildClientTable(clients) {
    const table = el("table", "grid compact clients");
    const head = el("thead");
    const headRow = el("tr");
    const headers = ["Name", "Address", "Last seen", "Fetches", "Revision",
                     "Failures", "Free", "Signal", "Uptime", "State"];
    for (const header of headers) {
      headRow.append(el("th", "", header));
    }
    head.append(headRow);
    const body = el("tbody");
    for (const client of clients) {
      const diag = client.diag || {};
      const line = el("tr");
      const detail = failureDetail(client, headers.length);
      const before = [
        client.name === "unknown" ? "(no name)" : client.name,
        client.address,
        whenText(client.last_seen) + " (" + agoText(client.last_seen) + ")",
        String(client.fetches),
        client.revision === "unknown" ? "\u2014" : client.revision,
      ];
      const after = [
        diagWithUnit(diag, "free", "KB"),
        diagWithUnit(diag, "rssi", "dBm"),
        diagUptime(diag.up),
        client.connected ? "connected" : "not connected",
      ];
      for (const cell of before) line.append(el("td", "", cell));
      const preview = previewLink(client);
      if (preview) line.children[1].replaceChildren(preview);
      line.append(failureCell(client, detail));
      for (const cell of after) line.append(el("td", "", cell));
      body.append(line);
      if ((client.events || []).length) body.append(detail);
    }
    table.append(head, body);
    const wrapper = el("div", "table-wrap");
    wrapper.append(table);
    wrapper.append(el("p", "note",
      "A device that cannot reach the daemon cannot report a problem here, so check \"Last seen\" first. "
      + "Failures counts the fetches the device has failed since it last started; click the number to see "
      + "when the daemon heard about them."));
    return wrapper;
  }

  // -- requests -------------------------------------------------------------

  async function request(path, method = "GET", data, adminToken) {
    const headers = {};
    if (adminToken) headers.Authorization = "Bearer " + adminToken;
    else if (method !== "GET" && csrfToken) headers["X-CSRF-Token"] = csrfToken;
    if (data !== undefined) headers["Content-Type"] = "application/json";
    const response = await fetch(path, { method, headers, cache: "no-store", credentials: "same-origin",
      body: data === undefined ? undefined : JSON.stringify(data) });
    const body = await response.json();
    if (!response.ok) {
      if (response.status === 401 && unlocked) lock();
      const error = new Error(body.error || "Configuration request failed");
      error.status = response.status; throw error;
    }
    return body;
  }

  // -- the tabs -------------------------------------------------------------

  function readStoredTab() {
    // Private browsing and a full disk can both refuse localStorage.
    try { return window.localStorage.getItem(STORAGE_KEY); } catch (_) { return null; }
  }
  function storeTab(name) {
    try { window.localStorage.setItem(STORAGE_KEY, name); } catch (_) { /* not available */ }
  }
  // -- the update and device banners --------------------------------------------

  // The update banner sits above every tab, Status included, which carries the
  // full details below. The device banner sits above every tab but Status, which
  // lists the devices. A dismissal is remembered for what it was about, so
  // something new brings the banner back. While an update is available and not
  // dismissed, the browser tab says so too: its title and its icon.
  const DISMISS_KEY = "presto-ai-dash.update-dismissed";
  const DEVICE_DISMISS_KEY = "presto-ai-dash.device-dismissed";
  const COLLECTOR_DISMISS_KEY = "presto-ai-dash.collector-dismissed";
  let updateRelease = null, deviceAttention = [];
  // The remote collectors that report an old copy of the collector file: they
  // are read from the account list, which the page keeps current.
  function outdatedCollectors() {
    return sources.filter(source => source.enabled && source.ingest &&
      source.ingest.collector_seen_at && source.ingest.collector_update === "available");
  }
  function collectorSignature(outdated) {
    return outdated.map(source => source.id + ":" + source.ingest.collector_latest).sort().join(",");
  }
  function dismissed(key) {
    try { return window.localStorage.getItem(key); } catch (_) { return null; }
  }
  function remember(key, value) {
    try { window.localStorage.setItem(key, value); } catch (_) { /* not stored */ }
  }
  function deviceSignature() {
    return deviceAttention.map(device => device.device_id + ":" + (device.update.reason || "")).sort().join(",");
  }
  const PAGE_TITLE = document.title;
  const PAGE_ICON = document.querySelector('link[rel="icon"]');
  function renderTabIndicator(show) {
    // For a person who has this page open in a tab they are not looking at.
    document.title = show ? "● Update available · " + PAGE_TITLE : PAGE_TITLE;
    if (PAGE_ICON) PAGE_ICON.setAttribute("href", show ? "/favicon-update.svg" : "/favicon.svg");
  }
  function renderUpdateBanner() {
    const release = updateRelease;
    const available = !!release && release.state === "available" && !!release.latest;
    const quiet = activeTab === "status";
    const showUpdate = available && dismissed(DISMISS_KEY) !== release.latest;
    element("update-banner").hidden = !showUpdate;
    const outdated = outdatedCollectors();
    const showCollectors = outdated.length > 0 &&
      dismissed(COLLECTOR_DISMISS_KEY) !== collectorSignature(outdated);
    element("collector-banner").hidden = !showCollectors;
    renderTabIndicator(showUpdate || showCollectors);
    if (showCollectors) {
      const first = outdated[0].ingest;
      element("collector-banner-text").textContent = outdated.length === 1
        ? "The remote collector on " + (first.collector_host || "another computer") + " is out of date (version " +
          first.collector_version + "; version " + first.collector_latest + " is available)."
        : outdated.length + " remote collectors are out of date.";
    }
    if (available) {
      element("update-banner-text").textContent = "Presto AI Dash " + release.latest +
        " is available (running " + release.running + ").";
    }
    const count = deviceAttention.length;
    element("device-banner").hidden = !count || quiet || dismissed(DEVICE_DISMISS_KEY) === deviceSignature();
    element("device-banner-text").textContent = count + (count === 1
      ? " Presto needs attention." : " Presto devices need attention.");
  }
  function applyRelease(release) {
    updateRelease = release || null;
    renderUpdateBanner();
  }
  function applyDevices(view) {
    deviceAttention = ((view && view.devices) || []).filter(
      device => device.update && device.update.needs_attention);
    renderUpdateBanner();
  }
  // Cached or stored answers only: neither read contacts a registry or a device.
  async function loadRelease() {
    if (!unlocked) return;
    try { applyRelease(await request("/api/admin/releases")); }
    catch (_) { /* the banner is a convenience; the Status tab reports problems */ }
    try { applyDevices(await request("/api/admin/devices")); }
    catch (_) { /* likewise */ }
  }

  function tabFromHash() {
    const name = (window.location.hash || "").replace(/^#/, "");
    return TABS.includes(name) ? name : null;
  }
  function showTab(name, updateHash = true) {
    const tab = TABS.includes(name) ? name : "services";
    activeTab = tab;
    updateHelp(tab);
    for (const other of TABS) {
      const button = element("tab-" + other);
      const panel = element("panel-" + other);
      const selected = other === tab;
      button.setAttribute("aria-selected", selected ? "true" : "false");
      button.tabIndex = selected ? 0 : -1;
      panel.hidden = !selected;
    }
    storeTab(tab);
    renderUpdateBanner();
    if (updateHash) {
      try { window.history.replaceState(null, "", TAB_HASHES[tab]); }
      catch (_) { window.location.hash = TAB_HASHES[tab]; }
    }
    if (tab === "status") refreshStatus();
    if (tab === "settings") { refreshConfig(); loadAlerts(); loadPrestoSetup(); }
  }
  // Unlocking opens a tab while the sign-in still holds ``busy``, so that tab's first
  // load is skipped. Load it again once the sign-in has finished.
  function loadOpenTab() {
    if (unlocked) showTab(activeTab, false);
  }
  function moveTabFocus(from, step) {
    const index = TABS.indexOf(from);
    let next = index + step;
    if (next < 0) next = TABS.length - 1;
    if (next >= TABS.length) next = 0;
    showTab(TABS[next]);
    element("tab-" + TABS[next]).focus();
  }

  // -- settings that belong to the whole daemon ------------------------------

  function selectedType() {
    return catalog.find((type) => type.id === element("source-type").value);
  }
  async function loadIngest() {
    // A separate call so a toggle change is visible without waiting for the next poll.
    try {
      ingestState = await request("/api/admin/ingest");
      renderIngest();
    } catch (_) { /* keep the last known switch state */ }
  }
  function renderIngest() {
    element("ingest-enabled").checked = !!ingestState?.enabled;
    element("ingest-enabled").disabled = !!ingestState?.locked_by_environment;
    element("ingest-lock").hidden = !ingestState?.locked_by_environment;
    renderCollectorInfo();
    renderRemoteAccounts();
  }
  async function loadDisplay() {
    // The Home display settings travel with the status payload, so the
    // control is read on its own, like the ingest switch.
    try {
      displayState = await request("/api/admin/display");
      renderDisplay();
    } catch (_) { /* keep the last known setting */ }
  }
  async function loadDemo() {
    // Demo mode is read on its own too, so the banner follows the switch.
    const version = ++demoReadVersion;
    try {
      const state = await request("/api/admin/demo");
      if (version !== demoReadVersion) return;
      demoState = state;
      renderDemo();
    } catch (_) { /* keep the last known state */ }
  }
  function renderDemo() {
    const on = !!demoState?.enabled;
    const locked = !!demoState?.locked_by_environment;
    element("demo-enabled").checked = on;
    element("demo-enabled").disabled = locked;
    element("demo-lock").hidden = !locked;
    // The banner is a child of the workspace, so it heads every tab.
    element("demo-banner").hidden = !on;
    // It says the real accounts are still there but not on screen, which is
    // the question a reader with services asks when the numbers look odd.
    element("demo-banner-hidden").hidden = !(on && sources.length > 0);
    element("demo-banner-off").disabled = locked;
    element("demo-banner-lock").hidden = !(on && locked);
    // The first-run offer: while no account is switched on. A fresh install
    // always carries a disabled placeholder for the sources dash.toml can
    // configure, so "no rows" would never be true for a new reader.
    const enabled = sources.filter((source) => source.enabled).length;
    element("demo-callout").hidden = !(demoState && !on && enabled === 0);
    element("demo-callout-button").disabled = locked;
    element("demo-callout-lock").hidden = !locked;
  }
  async function setDemoEnabled(enabled) {
    // One writer for the three controls: the Settings switch, the empty-list
    // callout and the banner's Turn demo off button.
    if (busy) { renderDemo(); return; }
    busy = true;
    ++demoReadVersion; // an older background read must not undo this write
    try {
      demoState = await request("/api/admin/demo", "PUT", {enabled: enabled});
      message(enabled ?
        "Demo mode on. The Presto shows sample data until you turn it off." :
        "Demo mode off. The Presto shows the real accounts on its next poll.");
    } catch (error) { message(error.message, true); }
    finally { busy = false; renderDemo(); }
  }
  function renderDisplay() {
    const value = displayState?.overflow_rows;
    element("overflow-rows").value = String(value ?? 1);
    element("overflow-rows").disabled = !!displayState?.locked_by_environment;
    element("display-lock").hidden = !displayState?.locked_by_environment;
    element("display-hint").hidden = !!displayState?.locked_by_environment;
  }

  // -- Set up a Presto -------------------------------------------------------

  async function loadPrestoSetup() {
    // A separate call, so the section reflects this running build without a reload.
    try {
      setupState = await request("/api/admin/presto-setup");
      renderPrestoSetup();
    } catch (_) { /* keep the last known state */ }
  }

  function renderPrestoSetup() {
    const available = !!setupState?.available;
    // Only claim the build has no app files when the daemon actually said so;
    // a read that has not succeeded yet must not look like a broken build.
    element("setup-unavailable").hidden = !(setupState && !available);
    element("setup-temporary-token").hidden = !setupState?.token_temporary;
    element("prepare-presto-setup").disabled = !available;
    for (const id of ["setup-host", "setup-port", "setup-name", "setup-wifi"]) element(id).disabled = !available;
    // Unticking the box must be impossible to miss: Wi-Fi is what makes the Presto work.
    const wifiOn = element("setup-wifi").checked;
    element("setup-wifi-warning").hidden = wifiOn;
    element("setup-wifi-label").classList.toggle("wifi-off", !wifiOn);
    if (!setupState?.daemon) return;
    if (!element("setup-host").value) element("setup-host").value = setupState.daemon.host || "";
    showBareHostWarning();
    if (!element("setup-port").value) element("setup-port").value = String(setupState.daemon.port || 8787);
    const suggested = (setupState.daemon.suggested || []).join(", ");
    element("setup-host-note").textContent = suggested
      ? "Suggested for this daemon: " + suggested + ". Use the address the Presto can reach; never localhost or a container's internal address."
      : "Use the daemon computer's LAN address, not localhost and not a container's internal address.";
  }

  // A short name with no dot resolves on most computers (they add the network's
  // domain) but not on the Presto, which then never reaches the daemon.
  function showBareHostWarning() {
    const host = element("setup-host").value.trim();
    element("setup-host-bare").hidden = !(host && !host.includes(".") && !host.includes(":"));
  }

  async function preparePrestoSetup() {
    if (busy) return;
    busy = true; element("prepare-presto-setup").disabled = true;
    try {
      const data = { host: element("setup-host").value.trim(), port: Number(element("setup-port").value) };
      const name = element("setup-name").value.trim();
      if (name) data.name = name;
      data.wifi = element("setup-wifi").checked;
      const result = await request("/api/admin/presto-setup", "POST", data);
      setupPrepared = result;
      element("copy-setup-code").textContent = "Copy";
      element("setup-unlock-code").textContent = result.unlock_code;
      element("download-setup-script").href = result.downloads.script;
      element("download-setup-handoff").href = result.downloads.handoff;
      element("setup-summary").textContent = "Presto AI Dash " + result.release
        + ", app revision " + result.label + ", for daemon " + result.daemon.host
        + ":" + result.daemon.port + "."
        + (result.wifi ? " The setup script will ask for the Wi-Fi network and password."
                       : " Wi-Fi is not being set: the Presto must already have Wi-Fi settings.");
      // The daemon's own look at the address: a heads-up, never a block.
      const warning = element("setup-address-warning");
      warning.textContent = (result.warnings || []).join(" ");
      warning.hidden = !warning.textContent;
      element("setup-downloads").hidden = false;
      // The result appears below the form: hide the button that made it, so it is
      // clear the click worked, and bring the result into view.
      element("setup-actions").hidden = true;
      element("setup-downloads").scrollIntoView({ behavior: "smooth", block: "nearest" });
      startSetupDownloads();
      message("Setup download ready. Copy the unlock code now: it is shown once.");
    } catch (error) { message(error.message, true); }
    finally { busy = false; renderPrestoSetup(); }
  }

  function startSetupDownloads() {
    // Both files, one after the other, so nobody has to find and click two links.
    // A browser may ask once to allow several downloads; the links stay on the
    // page in case it blocks one.
    ["download-setup-script", "download-setup-handoff"].forEach((id, index) => {
      setTimeout(() => {
        const link = element(id);
        const href = link.getAttribute("href");
        if (!href) return;
        const trigger = document.createElement("a");
        trigger.href = href;
        trigger.download = link.getAttribute("download") || "";
        trigger.hidden = true;
        document.body.append(trigger);
        trigger.click();
        trigger.remove();
      }, index * 400);
    });
  }

  // One click makes the next download from the form as it is now (change the form
  // first for different settings). The old result stays until the new one is ready.
  async function prepareAnotherSetup() {
    await preparePrestoSetup();
  }

  let copiedTimer = null;
  // The clipboard API exists only on HTTPS or on this same computer (localhost). A
  // daemon on another machine is plain HTTP, so the older copy command is the
  // fallback; failing that, the code is left selected for Ctrl+C.
  function copyWithCommand(text) {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed"; area.style.opacity = "0";
    document.body.append(area);
    area.select();
    let copied = false;
    try { copied = document.execCommand("copy"); } catch (_) { copied = false; }
    area.remove();
    return copied;
  }

  async function copySetupCode() {
    const text = element("setup-unlock-code").textContent || "";
    if (!text) return;
    const button = element("copy-setup-code");
    const note = element("copy-setup-note");
    note.hidden = true;
    let copied = false;
    if (navigator.clipboard && window.isSecureContext) {
      try { await navigator.clipboard.writeText(text); copied = true; } catch (_) { copied = false; }
    }
    if (!copied) copied = copyWithCommand(text);
    if (copied) {
      message("Setup unlock code copied.");
      // The message is up at the top of the page; say it where the eye already is.
      button.textContent = "Copied";
      clearTimeout(copiedTimer);
      copiedTimer = setTimeout(() => { button.textContent = "Copy"; }, 2000);
      return;
    }
    const range = document.createRange();
    range.selectNodeContents(element("setup-unlock-code"));
    const selection = window.getSelection();
    selection.removeAllRanges(); selection.addRange(range);
    // Beside the code, not in the message line at the top of the page, which is
    // scrolled out of sight when this panel is in view.
    note.textContent = "This browser would not copy it (a page served over plain HTTP often can't). " +
      "The code is selected: press Ctrl+C.";
    note.hidden = false;
  }
  // The reason the reader sees in words when the master switch is off.
  // It is text, not only a colour, so it is never missed.
  const MASTER_OFF_REASON = "Alerts are off for all services: no service chirps, lights up or " +
    "scrolls Home to an alarm. Turn the master switch on to use the settings below.";
  const MASTER_OFF_BANNER = "Alerts are off for all services";

  async function loadAlerts(quiet = false) {
    // The alert settings travel with the status payload, so they are read on
    // their own, like the display settings. A quiet read only refreshes the
    // master switch and the banners: it never rewrites the form the reader
    // is filling in.
    try {
      const previous = alertsState;
      alertsState = await request("/api/admin/alerts");
      if (quiet) { masterOn = alertsState.enabled !== false; renderMasterState(); }
      else renderAlerts();
      // A service's own thresholds are resolved against the global ones, so
      // the open cards are read again when the global ones move.
      if (!previous || previous.enabled !== alertsState.enabled
        || previous.warning_percent !== alertsState.warning_percent
        || previous.critical_percent !== alertsState.critical_percent) {
        await refreshOpenServiceAlerts();
      }
    } catch (_) { /* keep the last known settings */ }
  }
  function renderAlerts() {
    const state = alertsState || {};
    masterOn = state.enabled !== false;
    element("alert-master").checked = masterOn;
    element("alert-warning").value = String(state.warning_percent ?? 80);
    element("alert-critical").value = String(state.critical_percent ?? 95);
    element("alert-sound").checked = state.sound === true;
    element("alert-mute-hours").value = String(state.mute_hours ?? 4);
    element("alert-quiet").checked = !!state.quiet_hours;
    element("alert-quiet-start").value = state.quiet_start ?? "22:00";
    element("alert-quiet-end").value = state.quiet_end ?? "07:00";
    element("alert-pop").checked = state.pop_to_top !== false;
    element("alert-quiet-now").hidden = !state.quiet;
    renderMasterState();
  }
  // Everything that depends on the master switch: the banners, the reason in
  // words, the controls that cannot be used, and the summary line.
  function renderMasterState() {
    const off = !masterOn;
    const changed = lastMasterOn !== masterOn;
    lastMasterOn = masterOn;
    element("alert-master").checked = masterOn;
    element("alerts-banner").textContent = MASTER_OFF_BANNER;
    element("services-alerts-banner").textContent = MASTER_OFF_BANNER;
    element("alerts-banner").hidden = !off;
    element("services-alerts-banner").hidden = !off;
    element("alert-master-reason").hidden = !off;
    element("alert-master-summary").textContent =
      off ? "Alerts off for all services" : "Alerts on for every service";
    // The sound, the quiet hours and the scroll to an alarm are all the
    // master's business. They keep their values: only their use is stopped.
    for (const id of ["alert-sound", "alert-quiet", "alert-quiet-start",
      "alert-quiet-end", "alert-pop"]) setDisabled(id, off);
    for (const group of document.querySelectorAll(".service-alerts")) {
      applyServiceAlertDisabled(group);
    }
    // The chips on the account cards say whether a service alerts, so they
    // follow the master switch at once.
    if (changed) renderList();
  }
  function setDisabled(id, off) {
    const node = element(id);
    if (!node) return;
    node.disabled = off;
    if (off) node.setAttribute("aria-disabled", "true");
    else node.removeAttribute("aria-disabled");
  }
  function percentValue(id, fallback) {
    // An empty field must not send a broken value: the stored one is used.
    const raw = String(element(id).value || "").trim();
    if (raw === "") return fallback;
    const value = Number(raw);
    return Number.isFinite(value) ? value : fallback;
  }
  function muteHoursValue() {
    // The mute length is a whole number of hours, from 0 (until the user
    // presses again) to 48. Anything else is refused in words.
    const raw = String(element("alert-mute-hours").value || "").trim();
    if (raw === "") return null;
    const value = Number(raw);
    if (!Number.isInteger(value) || value < 0 || value > 48) return undefined;
    return value;
  }
  function alertValues() {
    return {
      enabled: element("alert-master").checked,
      warning_percent: percentValue("alert-warning", alertsState?.warning_percent ?? 80),
      critical_percent: percentValue("alert-critical", alertsState?.critical_percent ?? 95),
      sound: element("alert-sound").checked,
      quiet_hours: element("alert-quiet").checked,
      quiet_start: element("alert-quiet-start").value || "00:00",
      quiet_end: element("alert-quiet-end").value || "00:00",
      pop_to_top: element("alert-pop").checked,
      mute_hours: muteHoursValue(),
    };
  }
  async function saveAlerts() {
    if (busy) { renderAlerts(); return; }
    const wanted = alertValues();
    if (wanted.mute_hours === null) {
      message("The mute length must be a whole number of hours between 0 and 48.", true);
      renderAlerts();
      return;
    }
    if (wanted.mute_hours === undefined) {
      message("The mute length must be a whole number of hours between 0 and 48.", true);
      return;
    }
    const wasOn = masterOn;
    busy = true;
    try {
      alertsState = await request("/api/admin/alerts", "PUT", wanted);
      // The open cards are resolved against these values, so they are read
      // again: the master switch and the thresholds both moved.
      await refreshOpenServiceAlerts();
      if (wanted.enabled !== wasOn) {
        message(wanted.enabled ? "Alerts are on for every service." :
          "Alerts are off for all services. The settings below are kept for later.");
      } else {
        message("Alerts saved: warning at " + alertsState.warning_percent + "%, critical at " +
          alertsState.critical_percent + "%.");
      }
    } catch (error) { message(error.message, true); }
    finally { busy = false; renderAlerts(); }
  }
  async function refreshConfig() {
    try {
      configState = await request("/api/admin/config");
      renderConfig();
    } catch (error) { message(error.message, true); }
  }
  function renderConfig() {
    const container = element("config-table");
    container.replaceChildren();
    const settings = configState?.settings || [];
    if (!settings.length) {
      container.append(el("p", "note", "No effective configuration to show."));
      return;
    }
    container.append(buildTable(["Setting", "Value", "Comes from"],
      settings.map((entry) => [entry.name, String(entry.value), entry.origin])));
  }

  // -- one service's alert settings ------------------------------------------

  function globalPercent(key, fallback) {
    const value = alertsState?.[key];
    return typeof value === "number" ? value : fallback;
  }
  function serviceAlertDraft(id, state) {
    // What the form shows: the saved values, or what the reader has typed.
    let draft = serviceAlertDrafts.get(id);
    if (!draft) {
      draft = {
        enabled: state ? state.enabled !== false : true,
        warning: state && state.warning_percent !== null && state.warning_percent !== undefined
          ? String(state.warning_percent) : "",
        critical: state && state.critical_percent !== null && state.critical_percent !== undefined
          ? String(state.critical_percent) : "",
      };
      serviceAlertDrafts.set(id, draft);
    }
    return draft;
  }
  async function loadServiceAlerts(id, force = false) {
    // One service's own settings, read when its card is opened.
    if ((!force && serviceAlertStates.has(id)) || serviceAlertLoading.has(id)) return;
    serviceAlertLoading.add(id);
    try {
      const state = await request("/api/admin/sources/" + id + "/alerts");
      serviceAlertStates.set(id, state);
      serviceAlertDraft(id, state);
      renderList();
    } catch (error) { message(error.message, true); }
    finally { serviceAlertLoading.delete(id); }
  }
  async function refreshOpenServiceAlerts() {
    // The open cards, read again: their own thresholds are resolved against
    // the global ones, which may have moved.
    for (const id of [...expanded]) {
      if (serviceAlertStates.has(id)) await loadServiceAlerts(id, true);
    }
  }
  function numberField(id, labelText, ariaText, value, placeholder) {
    const label = document.createElement("label");
    label.htmlFor = id; label.textContent = labelText;
    const input = document.createElement("input");
    input.id = id; input.type = "number"; input.min = "1"; input.max = "100"; input.step = "1";
    input.inputMode = "numeric"; input.value = value;
    if (placeholder) input.placeholder = placeholder;
    input.setAttribute("aria-label", ariaText);
    return {label, input};
  }
  function renderServiceAlerts(source, detail) {
    // The Alerts group inside one expanded account card.
    const group = document.createElement("div");
    group.className = "service-alerts";
    group.dataset.id = source.id;
    group.append(el("h4", "", "Alerts"));
    const state = serviceAlertStates.get(source.id);
    if (!state) {
      group.append(el("p", "note", "Reading this service's alert settings..."));
      detail.append(group);
      loadServiceAlerts(source.id);
      return;
    }
    const draft = serviceAlertDraft(source.id, state);
    const summary = el("p", "note");
    if (!masterOn || state.master_off) {
      summary.textContent = "Alerts are off for all services, so this service does not alert.";
    } else if (state.effective?.enabled) {
      summary.textContent = "Alerts on for this service. Warning at " +
        state.effective.warning_percent + "%, critical at " + state.effective.critical_percent + "%.";
    } else {
      summary.textContent = "Alerts off for this service. Its thresholds are kept for later.";
    }
    group.append(summary);
    if (state.override_ignored) {
      const note = el("p", "note service-alerts-override");
      note.textContent = "override ignored: this service's own thresholds cannot be used, so the " +
        "global ones are used instead (" + state.effective.warning_percent + "% warning, " +
        state.effective.critical_percent + "% critical).";
      group.append(note);
    }
    const reason = el("p", "note service-alerts-reason");
    reason.textContent = MASTER_OFF_REASON;
    group.append(reason);

    const enabledLabel = document.createElement("label");
    enabledLabel.className = "check";
    const enabled = document.createElement("input");
    enabled.type = "checkbox"; enabled.id = "svc-alert-" + source.id + "-enabled";
    enabled.checked = draft.enabled;
    enabled.setAttribute("aria-label", "Alerts for this service (" + source.name + ")");
    enabled.addEventListener("change", () => { draft.enabled = enabled.checked; });
    enabledLabel.append(enabled, document.createTextNode("Alerts for this service"));
    group.append(enabledLabel);

    const warning = numberField("svc-alert-" + source.id + "-warning", "Warning percent",
      "Warning percent for " + source.name, draft.warning,
      "global " + globalPercent("warning_percent", 80));
    warning.input.addEventListener("input", () => { draft.warning = warning.input.value; });
    const critical = numberField("svc-alert-" + source.id + "-critical", "Critical percent",
      "Critical percent for " + source.name, draft.critical,
      "global " + globalPercent("critical_percent", 95));
    critical.input.addEventListener("input", () => { draft.critical = critical.input.value; });
    group.append(warning.label, warning.input, critical.label, critical.input);
    group.append(el("p", "note", "An empty field inherits the global value."));

    const actions = el("div", "actions");
    const save = document.createElement("button");
    save.type = "button"; save.id = "svc-alert-" + source.id + "-save";
    save.textContent = "Save";
    save.addEventListener("click", () => saveServiceAlerts(source));
    actions.append(save);
    group.append(actions);

    detail.append(group);
    applyServiceAlertDisabled(group);
  }
  function applyServiceAlertDisabled(group) {
    const off = !masterOn;
    for (const node of group.querySelectorAll("input, button")) {
      node.disabled = off;
      if (off) node.setAttribute("aria-disabled", "true");
      else node.removeAttribute("aria-disabled");
    }
    const reason = group.querySelector(".service-alerts-reason");
    if (reason) reason.hidden = !off;
  }
  function parsePercent(text) {
    // An empty field means "inherit the global value"; anything else must be
    // a whole number between 1 and 100.
    if (String(text).trim() === "") return null;
    const value = Number(text);
    if (!Number.isInteger(value) || value < 1 || value > 100) return undefined;
    return value;
  }
  async function saveServiceAlerts(source) {
    if (busy) return;
    const draft = serviceAlertDrafts.get(source.id);
    if (!draft) return;
    const warning = parsePercent(draft.warning);
    const critical = parsePercent(draft.critical);
    if (warning === undefined) {
      message("The warning percent must be a whole number between 1 and 100.", true); return;
    }
    if (critical === undefined) {
      message("The critical percent must be a whole number between 1 and 100.", true); return;
    }
    const body = {enabled: !!draft.enabled, warning_percent: warning, critical_percent: critical};
    busy = true;
    try {
      const saved = await request("/api/admin/sources/" + source.id + "/alerts", "PUT", body);
      serviceAlertStates.set(source.id, saved);
      serviceAlertDrafts.set(source.id, {
        enabled: saved.enabled !== false,
        warning: saved.warning_percent === null || saved.warning_percent === undefined
          ? "" : String(saved.warning_percent),
        critical: saved.critical_percent === null || saved.critical_percent === undefined
          ? "" : String(saved.critical_percent),
      });
      await reload();
      message("Alerts for " + saved.name + " saved: warning at " +
        saved.effective.warning_percent + "%, critical at " + saved.effective.critical_percent + "%.");
    } catch (error) { message(error.message, true); }
    finally { busy = false; renderList(); }
  }

  // -- the editor -----------------------------------------------------------

  function renderFields(settings = {}) {
    const type = selectedType();
    // Claude's local readers are hidden where no Claude Code files are found,
    // unless this account already turned one on: that account must see them.
    const collectorOnly = Boolean(type?.collector_only)
      && !(settings.usage_cache || settings.activity_logs);
    element("source-fields").replaceChildren();
    element("source-help").textContent = type?.id === "ollama" ?
      "Monitors local Ollama health and loaded models. The local API needs no key; this does not monitor Ollama Cloud subscription quotas." :
      type?.id === "opencode_go" ? "Read-only subscription meters for your OpenCode Go account; it never makes model requests. Use a dedicated key with an expiry. A restricted service-account key (Usage: Read) is the least-privilege choice but is not confirmed to show Go allowances, so check it first: the setup guide below shows how." :
      type?.id === "ollama_cloud" ? "Reads monthly included credits, purchased balance and reset dates (or legacy limits), plus separate rolling 7-day activity. Warning: Ollama keys have no read-only scope, so this key can also run models. Create a dedicated key named presto-ai-dash-monitor so you can revoke it alone. Local Ollama is a separate source." :
      type?.id === "codex" ? "Reads Codex subscription quotas using your ChatGPT login in Codex. Leave both paths blank for automatic discovery and the default profile. Separate accounts need separate Codex profile directories. OAuth stays with Codex; no pay-per-use API key is needed. Browser and device-code sign-in are buttons below; cancellation and sign-out are in this account's Setup section (open the account's row)." :
      type?.id === "litellm" ? "Reads the usage LiteLLM routed today: requests, tokens, spend, failures and the busiest model. Use a read-only Management key owned by an Admin (View Only) user, never the master key; the setup guide below shows how." :
      type?.id === "claude" && collectorOnly ? "Reads Claude Code's 5h/weekly subscription quotas as reported by a remote collector running beside Claude Code. No API key is needed. A reading goes stale when the collector has not reported for the time set above, and the Presto then shows how old it is." :
      type?.id === "claude" ? "Claude Code exports 5h/weekly subscription quotas after normal terminal responses. Save this source, then set up its exporter below. Readings go straight to the database; existing status-line output is preserved. No API key is needed. Idle readings become stale; the VS Code panel does not run the status line, but the optional usage cache reader reads the numbers Claude Code caches on disk for its /usage dialog." : "";
    // The setup guide stays inside the editor, below the source description.
    const guide = element("source-type-help");
    guide.replaceChildren();
    const guideLink = type ? helpLink("source-" + type.id.replace(/_/g, "-"),
                                      type.name + " setup guide") : null;
    if (guideLink) guide.append(guideLink);
    if (!type) return;
    const concealed = [];
    for (const field of type.fields) {
      const label = document.createElement("label");
      label.htmlFor = "field-" + field.key; label.textContent = field.label;
      const input = document.createElement("input");
      input.id = label.htmlFor; input.dataset.key = field.key;
      input.type = field.type === "int" ? "number" : field.type === "url" ? "url"
        : field.type === "bool" ? "checkbox" : "text";
      // These are paths and URLs, never a person's details: keep the browser
      // and the common password managers from offering a saved email here.
      input.autocomplete = "off";
      for (const hint of ["bwignore", "1pIgnore", "lpignore", "formType"]) {
        input.dataset[hint] = hint === "formType" ? "other" : "true";
      }
      if (field.type === "bool") {
        input.checked = Boolean(settings[field.key] ?? field.default);
      } else {
        input.value = settings[field.key] ?? field.default;
      }
      if (field.type === "int") {
        input.min = field.minimum; input.max = field.maximum; input.step = "1"; input.required = true;
      } else if (field.type === "url") input.required = true;
      // A hidden field keeps its input, so saving does not reset its value.
      const conceal = Boolean(field.hidden) && collectorOnly;
      if (conceal) { label.hidden = true; input.hidden = true; concealed.push(label, input); }
      element("source-fields").append(label, input);
      if (field.note && !conceal) {
        const note = document.createElement("p"); note.className = "note"; note.textContent = field.note;
        element("source-fields").append(note);
      }
    }
    element("key-section").hidden = !type.has_secret;
    if (type.id === "claude" && collectorOnly) {
      // No Claude Code files found by the daemon: the local readers are hidden
      // and the readings come from a collector. The button brings the settings
      // back for a profile in a place the daemon could not guess.
      const reveal = el("button", "", "Show local reader settings"); reveal.type = "button";
      reveal.addEventListener("click", () => {
        for (const node of concealed) node.hidden = false;
        reveal.remove();
        element("source-fields").append(...vscodePreset());
      });
      element("source-fields").prepend(noClaudeNote(), reveal);
    } else if (type.id === "claude") element("source-fields").append(...vscodePreset());
    if (type.id === "codex") element("source-fields").append(codexSignIn());
  }
  function codexSignIn() {
    // Sign-in is a setup step the user starts here. Pressing a button saves the
    // account first, because the sign-in belongs to a saved account.
    const box = el("div", "codex-setup");
    const remote = noCodexNote();
    const signIn = el("div", "codex-signin");
    signIn.append(el("p", "note", "Signing in saves this account first."));
    for (const [flow, label] of [["browser", "Sign in with browser"], ["device", "Sign in with device code"]]) {
      const button = el("button", "", label); button.type = "button";
      button.dataset.codexAction = flow;
      button.addEventListener("click", () => signInFromForm(flow));
      signIn.append(button);
    }
    const login = el("div", "codex-login");
    if (editing) login.dataset.codexLogin = editing.id;
    login.setAttribute("aria-live", "polite");
    signIn.append(login);
    box.append(remote, signIn);
    // A path typed in the executable box can make Codex usable after all, so the
    // choice follows that box: the buttons show only where a sign-in can start.
    const executable = element("field-executable");
    const refresh = () => {
      const usable = codexHere || !!(executable && executable.value.trim());
      remote.hidden = usable; signIn.hidden = !usable;
    };
    if (executable) executable.addEventListener("input", refresh);
    refresh();
    if (editing) paintCodexLogin(editing.id, login);
    return box;
  }
  function vscodePreset() {
    // One button for panel users: it only ticks the two local readers in the
    // form. The user still presses Save, and un-ticking works as before.
    const preset = document.createElement("button");
    preset.type = "button";
    preset.textContent = "Set up for VS Code";
    const note = document.createElement("p");
    note.className = "note";
    note.textContent = "Ticks both readers: the activity reader shows that Claude Code "
      + "is in use, from the session logs Claude Code writes on this machine, and the "
      + "usage cache reader shows the quota numbers Claude Code caches on this machine "
      + "for its own /usage dialog.";
    const status = document.createElement("p");
    status.className = "note";
    status.textContent = "";
    preset.addEventListener("click", () => {
      element("field-activity_logs").checked = true;
      element("field-usage_cache").checked = true;
      status.textContent = "Both readers are ticked. Press Save source to apply.";
      message("Both Claude readers are ticked in the form. Press Save source to apply.");
    });
    return [preset, note, status];
  }
  function editorToTop() {
    // The form scrolls inside its card, and a hidden element keeps its scroll
    // position: without this a form opened after a long one starts at the bottom.
    const card = element("editor-modal").querySelector(".modal-card");
    if (card) card.scrollTop = 0;
  }
  function openEditor(source = null) {
    edit(source);
    element("editor-modal").hidden = false;
    editorToTop();
  }
  function closeEditor() {
    editing = null;
    element("editor-modal").hidden = true;
    editorToTop();
    element("source-form").reset();
    element("source-fields").replaceChildren();
  }
  function edit(source = null) {
    editing = source ? { id: source.id, revision: source.revision } : null;
    element("editor-title").textContent = source ? "Edit source" : "Add source";
    element("source-type").disabled = !!source;
    if (source && !catalog.some((type) => type.id === source.type)) {
      const option = document.createElement("option");
      option.value = source.type; option.textContent = source.type + " (unavailable)";
      element("source-type").append(option);
    }
    element("source-type").value = source?.type ?? catalog[0]?.id ?? "";
    element("source-name").value = source?.name ?? selectedType()?.name ?? "";
    element("source-enabled").checked = source?.enabled ?? false;
    element("api-key").value = "";
    element("clear-key").checked = false;
    element("clear-key-label").hidden = !source?.has_key;
    element("key-help").textContent = source?.has_key ?
      "A key is stored. Leave blank to keep it, or enter a replacement." :
      "Enter a key if this endpoint requires one.";
    element("delete-source").hidden = !source;
    renderFields(source?.config ?? {});
    element("save-source").disabled = !selectedType();
    if (!selectedType()) {
      element("key-section").hidden = true;
      message("This source type is unavailable. Restore its module or delete this source.", true);
    }
  }

  // -- order, enable, edit --------------------------------------------------

  async function saveOrder(order, focusId) {
    const expected = sources.map(source => source.id);
    if (order.every((id, index) => id === expected[index])) return;
    busy = true;
    element("source-list").setAttribute("aria-busy", "true");
    message("Saving account order...");
    try {
      const data = await request("/api/admin/source-order", "PUT", {order, expected_order: expected});
      catalog = data.types; sources = data.sources; codexHere = data.codex_found !== false;
      message("Account order saved. Presto will update on its next poll.");
    } catch (error) {
      if (unlocked) {
        try { await reload(); } catch (_) { /* Keep the last confirmed list. */ }
      }
      message(error.message + ". Could not confirm the move; showing the last confirmed account order.", true);
    } finally {
      busy = false;
      element("source-list").removeAttribute("aria-busy");
      renderList();
      focusAccount(focusId);
    }
  }
  function focusAccount(id, action = "reorder") {
    const row = [...element("source-list").children].find(row => row.dataset.id === id);
    row?.querySelector('[data-action="' + action + '"]')?.focus({preventScroll: true});
  }
  async function setEnabled(source, checkbox) {
    if (busy) { checkbox.checked = source.enabled; return; }
    const enabled = checkbox.checked;
    busy = true; checkbox.disabled = true;
    element("source-list").setAttribute("aria-busy", "true");
    message("Saving source status...");
    try {
      const saved = await request("/api/admin/sources/" + source.id, "PUT",
        {enabled, revision: source.revision});
      sources = sources.map(item => item.id === saved.id ? saved : item);
      message(source.name + (enabled ? " enabled." : " disabled. Settings and key kept.") +
        " Presto will update on its next poll.");
    } catch (error) {
      if (unlocked) {
        try { await reload(); } catch (_) { /* Keep the last confirmed state. */ }
      }
      message(error.message + ". Showing the last confirmed source status.", true);
    } finally {
      busy = false; element("source-list").removeAttribute("aria-busy");
      renderList(); focusAccount(source.id, "enabled");
    }
  }
  function moveAccount(id, direction) {
    if (busy) return;
    const order = sources.map(source => source.id), index = order.indexOf(id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= order.length) return;
    [order[index], order[target]] = [order[target], order[index]];
    saveOrder(order, id);
  }
  function updateDrag() {
    const drag = dragging;
    if (!drag?.active) return;
    if (drag.y < 80) window.scrollBy(0, -12);
    else if (drag.y > window.innerHeight - 80) window.scrollBy(0, 12);
    const target = document.elementFromPoint(drag.x, drag.y)?.closest(".source");
    if (target && target !== drag.row) {
      const box = target.getBoundingClientRect();
      target.parentNode.insertBefore(drag.row,
        drag.y < box.top + box.height / 2 ? target : target.nextSibling);
    }
    drag.frame = requestAnimationFrame(updateDrag);
  }
  function finishDrag(cancel = false) {
    const drag = dragging;
    if (!drag) return;
    dragging = null; cancelAnimationFrame(drag.frame);
    const list = element("source-list");
    if (list.hasPointerCapture(drag.pointerId)) list.releasePointerCapture(drag.pointerId);
    drag.row.classList.remove("dragging");
    busy = false;
    if (cancel) { renderList(); focusAccount(drag.row.dataset.id); message("Account move cancelled."); return; }
    const order = [...element("source-list").children].map(row => row.dataset.id);
    saveOrder(order, drag.row.dataset.id);
  }

  // -- the account cards ----------------------------------------------------

  function summaryFigures(source) {
    const quota = source.quota || {};
    const parts = [];
    const activity = quota.local_activity;
    if (activity && activity.available && activity.last_request_at) {
      const age = ageText(activity.last_request_at);
      const minutes = age && age.endsWith("m") ? parseInt(age, 10) : 9999;
      const hours = age && age.endsWith("h") ? parseInt(age, 10) : 9999;
      if (minutes <= Math.round((quota.active_seconds || 300) / 60)) parts.push("in use " + age);
      else if (hours < 24) parts.push("used " + age + " ago");
    }
    if (quota.windows && quota.windows.length) {
      parts.push(quota.windows.map(window => window.label + " " + windowPercent(window)).join(" / "));
    } else if (quota.activity && typeof quota.activity.request_count === "number") {
      parts.push(quota.activity.request_count + " req");
    }
    if (!parts.length) parts.push(source.enabled ? (source.status || "no data") : "disabled");
    return parts.join(" · ");
  }
  function windowPercent(window) {
    return typeof window.used_percent === "number" ? Math.round(window.used_percent) + "%" : "--";
  }
  function freshnessChip(source) {
    const quota = source.quota || {};
    const measured = (quota.windows || []).filter(window => typeof window.used_percent === "number");
    if (!measured.length) return chip("no data", "chip-muted");
    const newest = measured.map(window => Date.parse(window.observed_at))
      .filter(moment => !Number.isNaN(moment)).sort((a, b) => b - a)[0];
    const age = newest ? ageText(new Date(newest).toISOString()) : null;
    const stale = measured.some(window => window.state === "stale");
    return chip((stale ? "stale " : "fresh ") + (age || "?"), stale ? "chip-stale" : "chip-fresh");
  }
  function sourceChip(source) {
    const quota = source.quota || {};
    const measured = (quota.windows || []).filter(window => typeof window.used_percent === "number");
    if (measured.length) {
      const newest = measured.slice().sort((a, b) =>
        Date.parse(b.observed_at) - Date.parse(a.observed_at))[0];
      if (newest.source) return chip(newest.source, "chip-source");
    }
    if (quota.local_activity && quota.local_activity.available) return chip("local logs", "chip-source");
    return null;
  }
  function alertsChip(source) {
    // A chip on the collapsed card line: it says the service does not alert,
    // and why. It is information, not a control. The master switch is read
    // from the alert settings, so the chip follows it at once and does not
    // wait for the next list refresh.
    const alerts = source.alerts || {};
    if (!masterOn) return chip("alerts off (global)", "chip-muted");
    if (alerts.service_enabled === false) return chip("alerts off", "chip-muted");
    return null;
  }
  function toggleCard(id) {
    const open = !expanded.has(id);
    if (open) expanded.add(id); else expanded.delete(id);
    const card = [...element("source-list").children].find(row => row.dataset.id === id);
    if (!card) return;
    const detail = card.querySelector(".card-detail");
    const toggle = card.querySelector('[data-action="toggle"]');
    if (detail) detail.hidden = !open;
    if (toggle) {
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
      const chevron = toggle.querySelector(".chevron");
      if (chevron) chevron.textContent = open ? "▾" : "▸";
    }
    // An open card reads its own alert settings.
    if (open) loadServiceAlerts(id);
  }
  function ingestAddress(reveal) {
    // The daemon builds it from the host this page was opened with, so the
    // status-line commands and this box carry the same address. Behind a proxy
    // there is no port to compare: the box is the person's to correct.
    return reveal.ingest_url;
  }
  function downloadSetupFile(reveal, url) {
    // The token is shown once and the daemon keeps only its hash, so the setup
    // file is made here, from what is on the page, and goes nowhere else.
    const body = JSON.stringify({
      kind: "presto-collector-setup", url: url, service: reveal.service,
      name: reveal.name || reveal.service, token_file: reveal.token_file, token: reveal.token,
    }, null, 2) + "\n";
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([body], {type: "application/json"}));
    link.download = "presto-collector-setup-" + reveal.token_file.replace(/\.token$/, "") + ".json";
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  function copyCell(text) {
    const container = document.createElement("div"); container.className = "ingest-line";
    const code = document.createElement("code"); code.className = "ingest-code";
    code.textContent = text;
    const copy = document.createElement("button"); copy.type = "button";
    copy.textContent = "Copy"; copy.setAttribute("aria-label", "Copy to the clipboard");
    copy.addEventListener("click", async () => {
      let copied = false;
      if (navigator.clipboard && window.isSecureContext) {
        try { await navigator.clipboard.writeText(text); copied = true; } catch (_) { copied = false; }
      }
      // Plain HTTP has no clipboard API; fall back, then select the text. The
      // page-top message line is out of sight here, so the button says it.
      if (!copied) copied = copyWithCommand(text);
      if (copied) {
        copy.textContent = "Copied";
        setTimeout(() => { copy.textContent = "Copy"; }, 2000);
      } else {
        const range = document.createRange(); range.selectNodeContents(code);
        const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
        copy.textContent = "Selected: press Ctrl+C";
        setTimeout(() => { copy.textContent = "Copy"; }, 4000);
      }
    });
    container.append(code, copy);
    return container;
  }
  function revealToken(source) {
    // tokenReveal holds the one-time response; it disappears on hide or revoke.
    if (!tokenReveal || tokenReveal.id !== source.id || !source.ingest.token_exists) return null;
    const box = document.createElement("div"); box.className = "token-box";
    const title = document.createElement("p"); title.className = "badge";
    title.textContent = "Remote token — shown only once, copy it now:";
    box.append(title);
    box.append(copyCell(tokenReveal.token));
    if (tokenReveal.collector_config) {
      // The simple route, and the first one shown: the collector's watch command
      // reads on a timer, and its setup command installs the file downloaded here.
      const label = document.createElement("p"); label.className = "note";
      label.textContent = (tokenReveal.service === "codex"
        ? "Codex has no status line, so the collector reads it on a timer. On the computer where Codex is signed in"
        : "Simplest setup, works for Claude Code in a terminal and in VS Code; its quota comes from Claude "
          + "Code's usage cache, which refreshes at irregular moments (open /usage to refresh it). "
          + "On the computer where Claude Code runs")
        + ": download presto_collector.py (Settings tab) and this setup file into the same "
        + "Downloads folder, run: python presto_collector.py setup, then keep it going with: "
        + "python presto_collector.py watch";
      const address = document.createElement("input"); address.type = "text";
      address.className = "setup-address"; address.setAttribute("aria-label", "Daemon address for the collector");
      address.value = ingestAddress(tokenReveal);
      const save = document.createElement("button"); save.type = "button";
      save.className = "setup-download"; save.textContent = "Download setup file";
      save.addEventListener("click", () => downloadSetupFile(tokenReveal, address.value.trim()));
      const addressNote = document.createElement("p"); addressNote.className = "note";
      addressNote.textContent = "The address the collector will send to. Check it is one the other "
        + "computer can reach (this page's address is filled in).";
      box.append(label, addressNote, address, save);
      const caution = document.createElement("p"); caution.className = "note";
      caution.textContent = "This way of reporting has been tested against a throwaway daemon, "
        + "not yet on a second real computer. Run it once with --once and read what it says.";
      box.append(caution);
    }
    if (tokenReveal.posix_snippet) {
      // Optional, Claude Code in a terminal only: the status line runs the collector
      // after every response, so the readings are live and nothing has to be kept
      // running. It is not a command to type: Claude Code feeds it its status JSON.
      const windows = /windows/i.test(navigator.userAgent || "");
      const options = [["Windows PowerShell", tokenReveal.powershell_snippet],
                       ["macOS, Linux or Git Bash (sh)", tokenReveal.posix_snippet]];
      if (!windows) options.reverse();
      const extra = document.createElement("div"); extra.className = "note";
      extra.append(el("p", "note",
        "Optional, for Claude Code in a terminal: accurate quota after every response from its status "
        + "line, with nothing to keep running. Save presto_collector.py somewhere permanent, put this in Claude Code's "
        + "settings.json as the status line command, and change only the path to presto_collector.py. "
        + "It is not for typing into a terminal: Claude Code runs it and feeds it its status."));
      extra.append(el("p", "note", options[0][0] + ":"), copyCell(options[0][1]));
      const others = document.createElement("details");
      others.append(el("summary", "", "Another kind of computer"),
                    el("p", "note", options[1][0] + ":"), copyCell(options[1][1]));
      extra.append(others);
      box.append(extra);
    }
    const dismiss = document.createElement("button"); dismiss.type = "button";
    dismiss.textContent = "Hide";
    dismiss.addEventListener("click", () => { tokenReveal = null; renderList(); });
    box.append(dismiss);
    return box;
  }
  // -- remote reports: one home, on the Settings tab ---------------------------

  function lastReportText(source) {
    return source.ingest.collector_seen_at ?
      "Last report: " + new Date(source.ingest.collector_seen_at).toLocaleString() +
      " from " + (source.ingest.collector_host || "unknown") : "No reports yet";
  }
  function collectorUpdateText(source) {
    // The version is the collector's own, reported with every message; the one
    // to compare it with is the file this daemon serves.
    const ingest = source.ingest;
    if (!ingest.collector_seen_at) return null;
    if (ingest.collector_update === "available") {
      return "The collector on " + (ingest.collector_host || "that computer") + " is version " +
        ingest.collector_version + " and version " + ingest.collector_latest + " is available. " +
        "Download it above and replace the file there; the status line command does not change.";
    }
    if (ingest.collector_update === "newer") {
      return "The collector on " + (ingest.collector_host || "that computer") + " is version " +
        ingest.collector_version + ", newer than the version " + ingest.collector_latest +
        " this daemon serves.";
    }
    return null;
  }
  function collectorStateCell(state) {
    // The Status tab's table: an old copy gets the steps beside the state.
    if (state !== "update available") return state;
    const cell = el("span");
    cell.append(state + " ");
    const how = helpLink("collector-update", "How to update");
    if (how) cell.append(how);
    return cell;
  }
  function openRemoteSettings() {
    showTab("settings");
    const panel = element("remote-setting");
    panel.open = true;
    loadIngest();
    panel.scrollIntoView({block: "start"});
    element("ingest-enabled").focus({preventScroll: true});
  }
  function remoteStatus(source) {
    // Connection information fills the shared Setup section. Navigation belongs
    // in the card footer, independently of which provider supplied the reading.
    const box = el("div", "remote-status");
    const known = ingestState !== null;
    const on = !!ingestState?.enabled;
    box.append(el("p", "note", [
      "Remote reports: " + (known ? (on ? "on" : "off") : "unknown"),
      source.ingest.token_exists ? "token set" : "no token yet",
      lastReportText(source).replace(/^Last report/, "last report").replace(/^No reports yet/, "no reports yet")
    ].concat(source.ingest.collector_update === "available" ? ["collector update available"] : []).join(" · ")));
    return box;
  }
  function remoteSettingsLink() {
    const link = el("a", "help-link", ingestState?.enabled ? "Manage remote reports" : "Set up remote reports");
    link.href = "#settings";
    link.addEventListener("click", (event) => { event.preventDefault(); openRemoteSettings(); });
    return link;
  }
  function renderCollectorInfo() {
    const box = element("collector-info");
    box.replaceChildren();
    const info = ingestState?.collector;
    if (!info) return;
    box.append(el("p", "note", info.file + " · version " + info.version + " · " +
      Math.max(1, Math.round(info.size / 1024)) + " KB. Compare this SHA-256 with the file after " +
      "you copy it to the other computer:"));
    box.append(copyCell(info.sha256));
  }
  function buildRemoteAccount(source) {
    const row = el("div", "remote-account");
    row.dataset.id = source.id;
    row.append(el("h5", "", source.name));
    row.append(el("p", "note", lastReportText(source)));
    const update = collectorUpdateText(source);
    if (update) {
      const note = el("p", "warning", update);
      if (source.ingest.collector_update === "available") {
        const how = helpLink("collector-update", "How to update the collector");
        if (how) note.append(" ", how);
      }
      row.append(note);
    }
    if (source.export_installed && source.ingest.token_exists) {
      row.append(el("p", "warning",
        "This account also uses the local Claude export. Use the export or a remote collector, not both."));
    }
    const controls = document.createElement("div"); controls.className = "actions";
    const create = document.createElement("button"); create.type = "button";
    create.textContent = source.ingest.token_exists ? "Rotate remote token" : "Create remote token";
    create.addEventListener("click", async () => {
      if (busy) return;
      busy = true; create.disabled = true;
      try {
        tokenReveal = await request("/api/admin/sources/" + source.id + "/ingest-token", "POST");
        tokenReveal.id = source.id;
        await reload();
        message("Remote token ready. Copy it now: it is shown only once.");
      } catch (error) { message(error.message, true); }
      finally { busy = false; create.disabled = false; renderList(); }
    });
    controls.append(create);
    if (source.ingest.token_exists) {
      const revoke = document.createElement("button"); revoke.type = "button";
      revoke.className = "danger"; revoke.textContent = "Revoke";
      revoke.addEventListener("click", async () => {
        if (!window.confirm("Revoke this account's remote token? Collectors using it are refused.")) return;
        if (busy) return;
        busy = true; revoke.disabled = true;
        try {
          await request("/api/admin/sources/" + source.id + "/ingest-token", "DELETE");
          tokenReveal = null;
          await reload();
          message("Remote token revoked. Install a new one to report again.");
        } catch (error) { message(error.message, true); }
        finally { busy = false; revoke.disabled = false; }
      });
      controls.append(revoke);
    }
    row.append(controls);
    // The guide for the remote token, beside the buttons that manage it.
    const tokenHelp = helpLink("remote-token", "About rotating and revoking tokens");
    if (tokenHelp) row.append(tokenHelp);
    const reveal = revealToken(source);
    if (reveal) row.append(reveal);
    return row;
  }
  function renderRemoteAccounts() {
    const box = element("remote-accounts");
    if (!box) return;
    element("remote-off-note").hidden = !ingestState || ingestState.enabled;
    box.replaceChildren();
    const accounts = sources.filter((source) => source.ingest);
    if (!accounts.length) {
      box.append(el("p", "note", "No account can report remotely yet. Add a Claude or Codex account on the Services tab."));
      return;
    }
    for (const source of accounts) box.append(buildRemoteAccount(source));
  }
  function renderList() {
    const list = element("source-list"), active = document.activeElement;
    const focusedId = list.contains(active) ? active.closest(".source")?.dataset.id : null;
    const focusedAction = active?.dataset.action;
    // The alert controls of an open card keep the keyboard focus when the
    // list is rebuilt underneath the reader.
    const focusedField = active?.id && active.id.startsWith("svc-alert-") ? active.id : null;
    list.replaceChildren();
    if (!sources.length) {
      const empty = document.createElement("p"); empty.textContent = "No sources configured. Add your first source.";
      list.append(empty);
    }
    for (const [index, source] of sources.entries()) {
      list.append(buildCard(source, index));
    }
    if (focusedId && focusedAction) focusAccount(focusedId, focusedAction);
    else if (focusedField) document.getElementById(focusedField)?.focus({preventScroll: true});
    renderRemoteAccounts();
    // The first-run callout appears and goes with the list's length.
    renderDemo();
    // An old remote collector is announced above every tab, like an old daemon.
    renderUpdateBanner();
  }
  function buildCard(source, index) {
    const card = document.createElement("article");
    card.className = "source card";
    card.classList.toggle("is-disabled", !source.enabled);
    card.dataset.id = source.id;

    const head = document.createElement("div"); head.className = "source-head";
    const toggle = document.createElement("button");
    toggle.className = "card-toggle"; toggle.type = "button"; toggle.dataset.action = "toggle";
    toggle.setAttribute("aria-expanded", expanded.has(source.id) ? "true" : "false");
    toggle.setAttribute("aria-controls", "detail-" + source.id);
    toggle.setAttribute("aria-label", "Show the details of " + source.name);
    const dot = document.createElement("span");
    dot.className = "dot dot-" + (source.enabled ? (source.status || "unknown") : "disabled");
    dot.setAttribute("aria-hidden", "true");
    const name = document.createElement("strong"); name.textContent = source.name;
    const figures = document.createElement("span");
    figures.className = "figures"; figures.textContent = summaryFigures(source);
    toggle.append(dot, name, figures, freshnessChip(source));
    const origin = sourceChip(source);
    if (origin) toggle.append(origin);
    const alerting = alertsChip(source);
    if (alerting) toggle.append(alerting);
    const chevron = document.createElement("span");
    chevron.className = "chevron"; chevron.setAttribute("aria-hidden", "true");
    chevron.textContent = expanded.has(source.id) ? "▾" : "▸";
    toggle.append(chevron);
    toggle.addEventListener("click", () => toggleCard(source.id));

    const handle = document.createElement("button"); handle.className = "drag-handle";
    handle.dataset.action = "reorder";
    handle.type = "button"; handle.textContent = "⠿";
    handle.setAttribute("aria-label", "Reorder " + source.name + ", position " + (index + 1) +
      " of " + sources.length + ". Drag or use Up and Down arrow keys.");
    handle.title = "Drag to reorder, or use Up / Down arrow keys";
    handle.disabled = sources.length < 2;
    handle.addEventListener("keydown", event => {
      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        event.preventDefault(); moveAccount(source.id, event.key === "ArrowUp" ? -1 : 1);
      }
    });
    handle.addEventListener("pointerdown", event => {
      if (busy || event.button !== 0 || sources.length < 2) return;
      event.preventDefault(); handle.focus(); busy = true;
      dragging = {row: card, handle, pointerId: event.pointerId, x: event.clientX, y: event.clientY,
        startY: event.clientY, active: false};
      // Capture on the stable list: moving a captured row would lose capture.
      element("source-list").setPointerCapture(event.pointerId);
    });
    const enabledLabel = document.createElement("label"); enabledLabel.className = "check source-enabled";
    const enabled = document.createElement("input"); enabled.type = "checkbox";
    enabled.checked = source.enabled; enabled.dataset.action = "enabled";
    enabled.setAttribute("aria-label", "Enable " + source.name);
    enabled.addEventListener("change", () => setEnabled(source, enabled));
    enabledLabel.append(enabled, document.createTextNode("Enabled"));
    const ordering = document.createElement("div"); ordering.className = "order-controls";
    for (const [direction, label, text] of [[-1, "up", "↑"], [1, "down", "↓"]]) {
      const move = document.createElement("button"); move.type = "button";
      move.className = "move-account"; move.textContent = text;
      move.dataset.action = label;
      move.title = "Move " + source.name + " " + label;
      move.setAttribute("aria-label", move.title);
      move.disabled = direction < 0 ? index === 0 : index === sources.length - 1;
      move.addEventListener("click", () => moveAccount(source.id, direction));
      ordering.append(move);
    }
    const button = document.createElement("button"); button.textContent = "Edit";
    button.dataset.action = "edit";
    button.addEventListener("click", () => { if (!busy) openEditor(source); });
    head.append(toggle, handle, enabledLabel, ordering, button);

    const detail = document.createElement("div");
    detail.className = "card-detail"; detail.id = "detail-" + source.id;
    detail.hidden = !expanded.has(source.id);
    card.append(head, detail);
    renderCardDetail(source, detail);
    return card;
  }
  // -- Codex sign-in ----------------------------------------------------------
  // One login per account at a time. The account list redraws every ten seconds,
  // so the state lives here and is painted into whichever card is on the page.

  const codexLogins = new Map();   // source id -> the daemon's login session
  const codexTimers = new Map();   // source id -> the status poll
  const LOGIN_OPEN = "pending";

  function stopCodexPoll(sourceId) {
    clearInterval(codexTimers.get(sourceId)); codexTimers.delete(sourceId);
  }
  function paintCodexLogin(sourceId, card) {
    // A card still being built is not in the document yet: it is passed in.
    // The account's card and the editor form can both show the sign-in.
    if (!card) {
      for (const each of document.querySelectorAll('[data-codex-login="' + sourceId + '"]')) {
        paintCodexLogin(sourceId, each);
      }
      return;
    }
    const box = card;
    const session = codexLogins.get(sourceId);
    box.replaceChildren();
    const open = !!session && session.status === LOGIN_OPEN;
    for (const button of box.parentElement.querySelectorAll("[data-codex-action]")) {
      if (button.dataset.codexAction !== "logout") button.disabled = open;
    }
    if (!session) return;
    if (open) {
      if (session.flow === "browser" && /^https:\/\//.test(session.auth_url || "")) {
        const link = el("a", "", "Open the Codex sign-in page");
        link.href = session.auth_url; link.target = "_blank"; link.rel = "noopener noreferrer";
        box.append(el("p", "note", "Finish signing in in the browser window, then come back here."), link);
      } else if (session.flow === "device") {
        const row = el("p", "", "Go to ");
        if (/^https:\/\//.test(session.verification_url || "")) {
          const link = el("a", "", session.verification_url);
          link.href = session.verification_url; link.target = "_blank"; link.rel = "noopener noreferrer";
          row.append(link);
        }
        row.append(" and enter the code ", el("strong", "", session.user_code || "(none)"));
        box.append(row);
      }
      const cancel = el("button", "", "Cancel sign-in"); cancel.type = "button";
      cancel.addEventListener("click", () => cancelCodexLogin(sourceId, session.id));
      box.append(cancel);
      return;
    }
    const text = session.status === "success" ? "Signed in. Codex quota appears after the next refresh." :
      session.status === "cancelled" ? "Sign-in cancelled." :
      session.status === "timeout" ? "Sign-in timed out. Start again if you still want to sign in." :
      (session.what || "Sign-in") + " failed" + (session.error ? ": " + session.error : ".");
    const outcome = el("p", session.status === "success" ? "note" : "error", text);
    box.append(outcome);
  }
  function pollCodexLogin(sourceId, sessionId) {
    stopCodexPoll(sourceId);
    const timer = setInterval(async () => {
      try {
        const session = await request("/api/admin/codex-logins/" + sessionId);
        codexLogins.set(sourceId, session);
        paintCodexLogin(sourceId);
        if (session.status !== LOGIN_OPEN) {
          stopCodexPoll(sourceId);
          if (session.status === "success") reload(true).catch(() => {});
        }
      } catch (error) {
        stopCodexPoll(sourceId);
        // The daemon forgot the login (a restart, or it aged out): say so.
        codexLogins.set(sourceId, {id: sessionId, status: "error", error: error.message});
        paintCodexLogin(sourceId);
      }
    }, 2000);
    codexTimers.set(sourceId, timer);
  }
  async function startCodexLogin(source, flow) {
    if (busy || codexTimers.has(source.id)) return;
    busy = true;
    try {
      const session = await request("/api/admin/sources/" + source.id + "/codex-login", "POST", {flow});
      codexLogins.set(source.id, session);
      paintCodexLogin(source.id);
      if (session.status === LOGIN_OPEN) pollCodexLogin(source.id, session.id);
      message("Codex sign-in started.");
    } catch (error) {
      // Say it in the card, next to the button that was pressed: the status
      // line at the top of the page is out of sight when the card is scrolled.
      codexLogins.set(source.id, {status: "error", error: error.message});
      paintCodexLogin(source.id);
      message(error.message, true);
    }
    finally { busy = false; }
  }
  async function cancelCodexLogin(sourceId, sessionId) {
    try {
      codexLogins.set(sourceId, await request(
        "/api/admin/codex-logins/" + sessionId + "/cancel", "POST", {}));
    } catch (error) { message(error.message, true); }
    stopCodexPoll(sourceId); paintCodexLogin(sourceId);
  }
  async function codexLogout(source) {
    if (busy) return;
    if (!window.confirm("Sign " + source.name + " out of Codex? Codex will need a new sign-in.")) return;
    busy = true;
    try {
      await request("/api/admin/sources/" + source.id + "/codex-logout", "POST", {});
      codexLogins.delete(source.id);
      message("Signed out of Codex.");
      await reload();
    } catch (error) {
      codexLogins.set(source.id, {status: "error", what: "Sign-out", error: error.message});
      paintCodexLogin(source.id);
      message(error.message, true);
    }
    finally { busy = false; }
  }

  function renderCardDetail(source, detail) {
    // Every provider fills the same template slots, in the same order. Provider
    // branches supply content; they do not decide where sections or links live.
    detail.append(element("service-card-detail-template").content.cloneNode(true));
    const readings = detail.querySelector("[data-card-readings]");
    const setupActions = detail.querySelector("[data-card-actions]");
    const connection = detail.querySelector("[data-card-connection]");
    const guides = detail.querySelector("[data-card-links]");
    guides.setAttribute("aria-label", source.name + " guides and setup");
    const type = catalog.find((item) => item.id === source.type);
    const keyStatus = source.has_key ? "key stored" :
      type && !type.has_secret ? (source.type === "claude" ? "Claude Code quota export" :
        source.type === "codex" ? "Codex-managed subscription login" :
        source.type === "ollama" ? "local API · no key required" :
        "no API key required") : "no stored key";
    const summary = detail.querySelector("[data-card-summary]");
    summary.textContent = source.type + " · " + (source.enabled ? source.status : "disabled") +
      " · " + keyStatus;
    if (source.type === "claude" && source.export_available === false) {
      setupActions.append(noClaudeNote());
    } else if (source.type === "claude") {
      const setup = document.createElement("button");
      setup.textContent = source.export_installed ? "Remove Claude export setup" : "Set up Claude export";
      setup.addEventListener("click", async () => {
        if (busy) return;
        busy = true; setup.disabled = true;
        try {
          await request("/api/admin/sources/" + source.id + "/claude-export", "POST",
            {revision: source.revision, action: source.export_installed ? "remove" : "install"});
          await reload();
          message(source.export_installed ? "Claude export removed; previous status line restored where applicable." :
            "Claude export configured. Reopen Claude Code in this profile and use it normally; quotas appear after a response.");
        } catch (error) { message(error.message, true); }
        finally { busy = false; setup.disabled = false; }
      });
      setupActions.append(setup);
    }
    if (source.type === "codex" && source.codex_found === false) {
      // No Codex on this machine: a sign-in cannot start, so say where to go.
      setupActions.append(noCodexNote());
    } else if (source.type === "codex") {
      // Sign-in is a setup step the user starts here; it never runs from polling.
      const buttons = [
        ["browser", "Sign in with browser", () => startCodexLogin(source, "browser")],
        ["device", "Sign in with device code", () => startCodexLogin(source, "device")],
        ["logout", "Sign out of Codex", () => codexLogout(source)],
      ];
      for (const [name, label, handler] of buttons) {
        const button = el("button", "", label); button.type = "button";
        button.dataset.codexAction = name;
        button.addEventListener("click", handler);
        setupActions.append(button);
      }
      const login = el("div", "codex-login"); login.dataset.codexLogin = source.id;
      login.setAttribute("aria-live", "polite");
      setupActions.after(login);
      paintCodexLogin(source.id, login);
    }
    // Remote reports are set up in one place, on the Settings tab: the card only
    // says where this account stands and links there.
    if (source.ingest) connection.append(remoteStatus(source));
    if (!setupActions.children.length && !connection.children.length) {
      connection.append(el("p", "note", "Use Edit to change this service's connection settings."));
    }
    if (source.quota) {
      for (const quota of source.quota.windows) {
        const meter = document.createElement("div"); meter.className = "quota " + quota.state;
        const text = document.createElement("p");
        const percentage = typeof quota.used_percent === "number" ? quota.used_percent.toFixed(1) + "%" : "";
        // A passed reset means the value is the last known one, not a reading.
        const passed = quota.reset_passed === true;
        const state = quota.state === "available" ? percentage :
          quota.state === "stale" ? percentage + (passed ? " (stale, last known)" : " (stale)") :
          quota.state;
        text.textContent = quota.label + " · " + state;
        if (quota.source) {
          // Every number says where it came from.
          text.textContent += " · " + quota.source;
        }
        if (quota.currency && typeof quota.used_amount === "number") {
          text.textContent += " · $" + quota.used_amount.toFixed(2);
          if (typeof quota.limit_amount === "number") text.textContent += " / $" + quota.limit_amount.toFixed(2);
        }
        meter.append(text);
        if (percentage && (quota.state === "available" || quota.state === "stale")) {
          const bar = document.createElement("progress"); bar.max = 100; bar.value = quota.used_percent;
          bar.setAttribute("aria-label", quota.label + " allowance used"); meter.append(bar);
        }
        if (quota.resets_at) {
          const reset = document.createElement("p"); reset.className = "note";
          reset.textContent = "Reset: " + new Date(quota.resets_at).toLocaleString() +
            (passed ? " (passed)" : "");
          meter.append(reset);
        }
        readings.append(meter);
      }
      const balance = source.quota.cloud_balance;
      if (balance) {
        const facts = el("div", "reading-facts");
        for (const [key, label] of [["included_remaining_usd", "Included credits left"],
                                   ["purchased_remaining_usd", "Purchased credits left"]]) {
          if (typeof balance[key] !== "number") continue;
          const fact = el("div", "reading-fact");
          fact.append(el("span", "note", (balance.state === "stale" ? "Last known · " : "") + label),
            el("strong", "", "$" + balance[key].toFixed(2))); facts.append(fact);
        }
        if (facts.children.length) readings.append(facts);
      }
      if (source.quota.error) {
        const error = document.createElement("p"); error.textContent = source.quota.error; readings.append(error);
      }
      if (source.quota.activity) {
        const activity = source.quota.activity;
        const heading = el("p", "reading-title", (activity.state === "stale" ? "Last known activity" : "Activity") +
          (activity.range ? " · rolling " + activity.range : " · reported period"));
        readings.append(heading);
        const facts = el("div", "reading-facts");
        const money = (amount) => new Intl.NumberFormat(undefined,
          {style: "currency", currency: "USD", maximumFractionDigits: amount > 0 && amount < .01 ? 5 : 2}).format(amount);
        const measurements = [["Requests", activity.request_count.toLocaleString()]];
        if (typeof activity.usage_usd === "number") measurements.push(["Requests valued at", money(activity.usage_usd)]);
        if (typeof activity.input_tokens === "number" && typeof activity.output_tokens === "number") {
          measurements.push(["Tokens", new Intl.NumberFormat(undefined, {notation: "compact", maximumFractionDigits: 2})
            .format(activity.input_tokens + activity.output_tokens)]);
        }
        for (const [label, value] of measurements) {
          const fact = el("div", "reading-fact");
          fact.append(el("span", "note", label), el("strong", "", value)); facts.append(fact);
        }
        readings.append(facts);
        const range = document.createElement("p"); range.className = "note";
        range.textContent = new Date(activity.from).toLocaleDateString() + " – " +
          new Date(activity.until).toLocaleString() + " · separate from billing month"; readings.append(range);
        if (activity.error) readings.append(el("p", "note", activity.error));
      }
      if (source.quota.note) {
        const note = document.createElement("p"); note.className = "note";
        note.textContent = source.quota.note; readings.append(note);
      }
    }
    if (source.provenance) {
      // Labelled lines: each one says where its number comes from.
      for (const key of ["quota", "mod", "activity", "usage_cache", "usage_cache_refreshes",
                         "credit", "status_note"]) {
        const line = source.provenance[key];
        if (!line) continue;
        const paragraph = document.createElement("p"); paragraph.className = "note";
        paragraph.textContent = line; readings.append(paragraph);
      }
    }
    if (Array.isArray(source.notices)) {
      // Why the status is not plain ok, in words, and what to do about it.
      for (const notice of source.notices) {
        const box = el("div", "warning");
        box.append(el("strong", "", notice.message));
        if (notice.reason) box.append(el("p", "note", "LiteLLM says: " + notice.reason));
        if (notice.hint) box.append(el("p", "note", notice.hint));
        readings.append(box);
      }
    }
    if (Array.isArray(source.readings) && source.readings.length) {
      // A service with no allowance windows: its facts, each with its label.
      const facts = el("div", "reading-facts");
      for (const [label, value] of source.readings) {
        const fact = el("div", "reading-fact");
        fact.append(el("span", "note", label), el("strong", "", value)); facts.append(fact);
      }
      readings.append(el("p", "reading-title", "Status: " + (source.status || "no data")), facts);
    }
    if (!readings.children.length) readings.append(el("p", "note", "Status: " + (source.status || "no data")));
    renderServiceAlerts(source, detail.querySelector("[data-card-alerts]"));
    const sourceGuide = helpLink("source-" + source.type.replace(/_/g, "-"),
                               (type?.name || source.type) + " setup guide");
    if (sourceGuide) guides.append(sourceGuide);
    const accountGuide = helpLink("account", "Account actions guide");
    if (accountGuide) guides.append(accountGuide);
    if (source.ingest) guides.append(remoteSettingsLink());
  }

  // -- the status tab -------------------------------------------------------

  async function refreshStatus() {
    if (!unlocked || busy) return;
    try {
      statusState = await request("/api/admin/status");
      applyRelease(statusState.release); applyDevices({devices: statusState.devices});
      renderStatus();
      await refreshLog();
    } catch (error) { message(error.message, true); }
  }
  // The log: the newest lines, 100 at a time. "Show more" asks for 100 more of the
  // same list, so the page never holds more than the daemon's buffer (2000 lines).
  const LOG_STEP = 100;
  let logShown = LOG_STEP, logTimer = null;
  function logTime(value) {
    // The time of day; another day's lines carry their date too.
    const moment = new Date(Date.parse(value));
    if (Number.isNaN(moment.getTime())) return "unknown";
    const today = new Date().toDateString() === moment.toDateString();
    return today ? moment.toLocaleTimeString() :
      moment.toLocaleDateString(undefined, {month: "short", day: "numeric"}) + " " + moment.toLocaleTimeString();
  }
  async function refreshLog() {
    if (!unlocked) return;
    const level = element("log-level").value, text = element("log-search").value.trim();
    const view = await request("/api/admin/logs?limit=" + logShown +
      "&level=" + encodeURIComponent(level) + "&q=" + encodeURIComponent(text));
    const box = element("log-lines");
    // Keep the reader's place: a refresh that adds lines at the top must not
    // pull the list out from under them.
    const place = box.scrollTop;
    box.replaceChildren(...view.lines.map((line) => {
      const row = el("div", "log-line " + line.level);
      const stamp = el("span", "log-time", logTime(line.time)); stamp.title = whenText(line.time);
      row.append(stamp, el("span", "log-level", line.level),
        el("span", "log-text", line.message + (line.count > 1 ? "  x" + line.count : "")),
        el("span", "log-from", line.logger));
      return row;
    }));
    box.scrollTop = place;
    const filtered = level !== "DEBUG" || text;
    element("log-count").textContent = !view.held ? "Nothing logged yet." :
      !view.matched ? "No line matches. The daemon holds " + view.held + " lines, and logs at " +
        view.level + " and above." :
      "Showing " + view.lines.length + " of " + view.matched + (filtered ? " matching" : "") +
        " lines (the daemon keeps the last " + view.capacity + ", and logs at " + view.level + " and above).";
    const more = element("log-more");
    more.hidden = view.lines.length >= view.matched;
    more.textContent = "Show " + Math.min(LOG_STEP, view.matched - view.lines.length) + " more";
  }
  element("log-more").addEventListener("click", () => {
    logShown += LOG_STEP; refreshLog().catch((error) => message(error.message, true));
  });
  element("log-level").addEventListener("change", () => {
    logShown = LOG_STEP; refreshLog().catch((error) => message(error.message, true));
  });
  element("log-search").addEventListener("input", () => {
    clearTimeout(logTimer); logShown = LOG_STEP;
    logTimer = setTimeout(() => refreshLog().catch((error) => message(error.message, true)), 300);
  });
  // -- Presto devices and the daemon release ------------------------------
  // Both are read-only. A device record is the daemon's durable view of one
  // Presto; the release block is a cached registry result. Neither is a
  // reason to run anything, and neither can clear a warning on its own.
  function revisionText(value) {
    if (!value || !value.revision) return "unknown";
    return value.scheme + " " + String(value.revision).slice(0, 12) +
      (Number.isInteger(value.build) ? " (build " + value.build + ")" : "");
  }
  function deviceStateLabel(device) {
    const update = device.update || {};
    return (update.state || "unknown") + (update.reason ? " (" + update.reason + ")" : "");
  }
  function deviceAdvice(device) {
    const reason = (device.update || {}).reason;
    if (reason === "usb_update_required") {
      // Setup always turns on updates over the air. A Presto on the slot layout
      // that still needs USB has lost them; one on the old layout never had them.
      if ((device.reported || {}).scheme === "slot-v1") {
        return "This Presto is not accepting app updates over the air: its firmware changed " +
          "since it was set up, or its update settings are missing. Run Set up a Presto again " +
          "once over USB to turn them back on.";
      }
      return "This Presto was set up before app updates over the air existed. Run Set up a " +
        "Presto once over USB: it moves the Presto to the new layout, and later updates " +
        "arrive from the daemon.";
    }
    if (reason === "revision_uncomparable") {
      if ((device.reported || {}).scheme === "slot-v1") {
        return "The daemon cannot establish which app build is older. Automatic updates require a known older build.";
      }
      return "The reported and expected revisions cannot be compared. Check the device over USB " +
        "and run the setup utility to repair it.";
    }
    if (reason === "bundle_unavailable") {
      return "The daemon cannot read its own Presto app bundle, so it cannot say what the device " +
        "should run. Reinstall the daemon from a release wheel or image.";
    }
    if (reason === "registry_full") {
      return "The daemon already keeps the maximum of 64 devices, so this one is not recorded.";
    }
    if (reason === "state_unavailable") {
      return "The daemon cannot read its device records. Check the database and the log.";
    }
    if (reason) return "Reported by the device: " + reason + ". See the log for the same code.";
    if (device.comparison === "different" && (device.update || {}).state === "current") {
      return "The installed app build is the same age or newer. No automatic update is needed.";
    }
    return "The installed app matches this daemon's. This is the device's own report, not a USB check.";
  }
  // The steps and the guide for a device that needs a person. Shown beside the
  // warning, not inside the folded row, so the fix is visible without opening it.
  const DEVICE_FIX_STEPS = {
    usb_update_required: [
      "Open the Settings tab and choose Set up a Presto.",
      "Download presto_setup.py and the setup file it prepares, to the computer the Presto is plugged into by USB.",
      "Run: python presto_setup.py",
      "The installed revision here changes to the expected one when the Presto reports again; later updates arrive over the air.",
    ],
    revision_uncomparable: [
      "Plug the Presto into a computer by USB.",
      "Run Set up a Presto from the Settings tab to reinstall the app.",
    ],
  };
  function deviceFix(device) {
    const update = device.update || {};
    if (!update.needs_attention) return null;
    if (update.reason === "revision_uncomparable" && (device.reported || {}).scheme === "slot-v1") return null;
    const box = el("div", "device-advice");
    box.append(el("p", "", deviceAdvice(device)));
    const steps = DEVICE_FIX_STEPS[update.reason];
    if (steps) {
      const list = el("ol", "");
      for (const step of steps) list.append(el("li", "", step));
      box.append(list);
    }
    const links = el("div", "guide-slot");
    const guide = helpLink("device-usb-update", "How to update a Presto over USB");
    const problems = helpLink("device-usb-problems", "If the update fails");
    if (guide) links.append(guide);
    if (problems) links.append(problems);
    box.append(links);
    return box;
  }
  function factsList(pairs) {
    const list = el("dl", "facts");
    for (const [name, value] of pairs) {
      list.append(el("dt", "", name), el("dd", "", String(value)));
    }
    return list;
  }
  function renderDeviceAttempts(box, detail) {
    const attempts = detail.attempts || [];
    if (!attempts.length) {
      box.append(el("p", "note", "No update attempt has ever been recorded for this device."));
      return;
    }
    box.append(buildTable(
      ["Attempt", "Status", "Issued", "Started", "Finished", "Phase", "Error", "Recovery"],
      attempts.map(attempt => [
        "#" + attempt.attempt_no, attempt.status, whenText(attempt.issued_at),
        whenText(attempt.started_at), whenText(attempt.finished_at),
        attempt.last_phase || "—", attempt.error_code || "—", attempt.recovery || "—"])));
  }
  async function loadDeviceDetail(deviceId, box) {
    try {
      const detail = await request("/api/admin/devices/" + deviceId);
      renderDeviceAttempts(box, detail);
    } catch (error) {
      box.replaceChildren(el("p", "note", error.message));
    }
  }
  const REMOVE_DEVICE_REASONS = {
    device_online: "That Presto is online, so its record would come straight back. Remove a "
      + "record only after the Presto has gone quiet.",
    not_found: "That record is already gone.",
  };

  async function removeDevice(device) {
    if (busy || !window.confirm("Remove the record of " + device.name + "? Nothing on the Presto "
      + "changes. If it reports again it is listed as a new device, without this history.")) return;
    busy = true;
    try {
      await request("/api/admin/devices/" + encodeURIComponent(device.device_id), "DELETE");
      message("Removed the record of " + device.name + ".");
    } catch (error) {
      message(REMOVE_DEVICE_REASONS[error.message] || error.message, true);
    } finally { busy = false; }
    await refreshStatus();
  }

  function removeDeviceControl(device) {
    const box = el("div", "actions");
    const button = el("button", "", "Remove this record");
    button.type = "button";
    button.title = "Forget this Presto on this daemon. The Presto itself is not changed.";
    button.addEventListener("click", () => removeDevice(device));
    box.append(button);
    return box;
  }

  function buildDeviceList(devices) {
    const wrap = el("div", "device-list");
    for (const device of devices) {
      const update = device.update || {};
      const block = el("details", update.needs_attention ? "device needs-attention" : "device");
      const summary = el("summary");
      summary.append(el("strong", "", device.name + " "),
        el("span", "note", device.connected ? "online" : "offline"),
        el("span", "note", " · " + revisionText(device.reported) + " installed, " +
          revisionText(device.expected) + " expected"),
        el("span", "note", " · " + deviceStateLabel(device)));
      block.append(summary);
      const fix = deviceFix(device);
      if (!fix) block.append(el("p", "note", deviceAdvice(device)));
      const body = el("div", "");
      body.append(factsList([
        ["Device ID", device.device_id],
        ["Connection", device.connected ? "online" : "last seen " + whenText(device.last_seen_at) +
          (device.last_seen_is_checkpoint ? " (a checkpoint; no report since this daemon started)" : "")],
        ["Installed", revisionText(device.reported)],
        ["Expected", revisionText(device.expected)],
        ["Bootstrap", device.bootstrap_version === null ? "none (legacy install)" :
          "v" + device.bootstrap_version],
        ["Capabilities", (device.capabilities || []).join(", ") || "none"],
        ["Update state", deviceStateLabel(device)],
        ["Attempts", (update.attempts_started || 0) + " of " + (update.attempt_limit || 3)],
        ["Automatic update", update.ota_enabled ? "enabled" : "not enabled in this build"],
        ["USB observation", device.usb_observation ? "recorded" :
          "none; this row is the device's own report"],
        ["Last recovery", update.last_recovery_at
          ? whenText(update.last_recovery_at) + " (" + (update.last_recovery_kind || "unknown") + ")"
          : "never"],
      ]));
      const attemptsBox = el("div", "");
      body.append(attemptsBox);
      if (!device.connected) body.append(removeDeviceControl(device));
      block.append(body);
      // The attempt history is fetched only when someone opens the row.
      block.addEventListener("toggle", () => {
        if (block.open && attemptsBox.dataset.loaded !== "1") {
          attemptsBox.dataset.loaded = "1";
          loadDeviceDetail(device.device_id, attemptsBox);
        }
      });
      if (fix) {
        const item = el("div", "device-item");
        item.append(block, fix);
        wrap.append(item);
      } else {
        wrap.append(block);
      }
    }
    return wrap;
  }
  function renderDevices() {
    const box = element("status-devices");
    box.replaceChildren();
    const devices = (statusState && statusState.devices) || [];
    const attention = (statusState && statusState.device_attention_count) || 0;
    if (!devices.length) {
      box.append(el("p", "note", "No Presto has reported a device ID yet. Run the setup utility " +
        "in Settings, or update an existing device over USB, and it appears here."));
      return;
    }
    box.append(el("p", attention ? "banner" : "note", attention
      ? attention + (attention === 1 ? " device needs attention" : " devices need attention")
      : "No recorded device needs attention."));
    box.append(buildDeviceList(devices));
  }
  const RELEASE_ERRORS = {
    timeout: "the registry did not answer in time",
    network_error: "the registry could not be reached",
    http_error: "the registry answered with an error",
    rate_limited: "the registry asked for fewer requests; it will be asked again later",
    auth_challenge: "the registry's sign-in step was not what was expected",
    invalid_metadata: "the registry's answer could not be understood",
    incomplete_listing: "the registry's list of releases could not be read to the end",
    no_eligible_release: "the registry lists no usable release",
    running_version_unknown: "the running version is not a numbered release",
    state_unavailable: "the saved result could not be read",
  };
  const REGISTRY_NAMES = {pypi: "PyPI (pypi.org)", ghcr: "GitHub Container Registry (ghcr.io)",
    development: "none: this is a development build"};
  function releaseStateText(release) {
    const found = release.latest ? " (last result: " + release.latest + ")" : "";
    switch (release.state) {
      case "disabled":
        return release.channel === "development"
          ? "not checked: this is a development build, not a published release"
          : "not checked: release checks are switched off";
      case "unknown": return "no check has finished yet";
      case "checking": return "checking now";
      case "current":
        return release.running_note === "version_ambiguous"
          ? "no newer release was found (this copy cannot be confirmed as the final release; see below)"
          : "up to date: no newer release was found";
      case "available": return "a newer release is available: " + release.latest;
      case "stale": return "not recently checked: the last successful check is over 48 hours old" + found;
      case "error":
        return "could not check: " + (RELEASE_ERRORS[release.error] || "the check failed") + found;
      default: return release.state;
    }
  }
  let releaseWatch = null;
  function watchRelease(tries = 12) {
    // Poll the cached result while a queued check runs; it is a read only.
    clearTimeout(releaseWatch);
    releaseWatch = setTimeout(async () => {
      await refreshStatus();
      const release = statusState && statusState.release;
      if (release && release.checking && tries > 0) watchRelease(tries - 1);
    }, 2500);
  }
  async function checkForUpdates(button) {
    button.disabled = true;
    try {
      const result = await request("/api/admin/releases/check", "POST", {});
      message(result.status === "coalesced" ? "A check is already running." : "Checking for updates.");
      await refreshStatus();
      watchRelease();
    } catch (error) {
      const text = {
        check_throttled: "A check started less than a minute ago. Try again shortly.",
        rate_limited: "The registry asked to be left alone for a while. The daemon will try again later.",
        release_checks_disabled: "This installation does not check for releases.",
      }[error.message] || error.message;
      message(text, true);
      button.disabled = false;
    }
  }
  function renderRelease() {
    const box = element("status-release");
    box.replaceChildren();
    const release = statusState && statusState.release;
    if (!release) {
      box.append(el("p", "note", "No release information."));
      return;
    }
    const available = release.state === "available";
    if (available) {
      box.append(el("p", "banner", "A newer Presto AI Dash is available: " + release.running +
        " -> " + release.latest + ". Nothing is installed for you; follow the steps below."));
    } else if (release.state === "error" || release.state === "stale") {
      box.append(el("p", "note", "This installation is not confirmed to be up to date."));
    }
    const facts = [
      ["Running", release.running],
      ["Registry", REGISTRY_NAMES[release.channel] || release.channel],
      ["State", releaseStateText(release)],
      ["Newest eligible", release.latest || "—"],
      ["Last checked", release.checked_at ? whenText(release.checked_at) : "never"],
      ["Last attempt", release.last_attempt_at ? whenText(release.last_attempt_at) : "never"],
    ];
    if (release.next_check_at && release.can_check) facts.push(["Next check", whenText(release.next_check_at)]);
    box.append(factsList(facts));
    if (release.source_url && /^https:\/\//.test(release.source_url)) {
      const link = el("a", "", available ? "Release details" : "Official release page");
      link.href = release.source_url; link.target = "_blank"; link.rel = "noopener noreferrer";
      const line = el("p", "note"); line.append(link); box.append(line);
    }
    if (release.running_note === "version_ambiguous") {
      box.append(el("p", "note", "Version " + release.running + " was also used by early release " +
        "candidates, before candidates carried their own number. This page cannot tell which one " +
        "this copy is, and does not claim it is the final release. If you installed it before the " +
        "final release existed, use the named install command below."));
    }
    if (release.can_check) {
      const row = el("p", "");
      const button = el("button", "", release.checking ? "Checking…" : "Check for updates");
      button.type = "button"; button.disabled = !!release.checking;
      button.addEventListener("click", () => checkForUpdates(button));
      row.append(button); box.append(row);
      if (release.checking) watchRelease();
    }
    const instructions = release.instructions || {};
    if (instructions.note) box.append(el("p", "note", instructions.note));
    for (const group of instructions.groups || []) {
      box.append(el("h4", "", group.title));
      for (const step of group.steps) {
        box.append(step.kind === "command" ? copyCell(step.text) : el("p", "note", step.text));
      }
    }
    if (instructions.verify) box.append(el("p", "note", "Then: " + instructions.verify));
  }

  function renderStatus() {
    const state = statusState;
    if (!state) return;
    const daemon = element("status-daemon");
    daemon.replaceChildren();
    const facts = [
      ["Version", state.daemon.version],
      ["Database schema", "v" + state.daemon.schema_version],
      ["Uptime", state.daemon.uptime],
      ["Poll interval", state.daemon.poll_interval + " s"],
      ["Started", whenText(state.daemon.started_at)],
      ["Listening on", state.daemon.host + ":" + state.daemon.port],
      ["Log level", state.daemon.log_level],
    ];
    for (const [name, value] of facts) {
      daemon.append(el("dt", "", name), el("dd", "", String(value)));
    }
    renderDevices();
    renderRelease();
    const clients = state.clients || [];
    const clientBox = element("status-clients");
    clientBox.replaceChildren();
    if (!clients.length) {
      clientBox.append(el("p", "note", "No client has fetched the status endpoint yet."));
    } else {
      clientBox.append(buildClientTable(clients));
    }
    const accounts = state.accounts || [];
    const accountBox = element("status-accounts");
    accountBox.replaceChildren();
    if (!accounts.length) {
      accountBox.append(el("p", "note", "No accounts are configured."));
    } else {
      accountBox.append(buildTable(["Account", "Last collection", "Status", "Last problem"],
        accounts.map(account => [account.name + (account.enabled ? "" : " (disabled)"),
          whenText(account.last_collection), account.status, account.last_problem])));
    }
    const readerBox = element("status-readers");
    readerBox.replaceChildren();
    const readers = state.readers || [];
    const collectors = state.collectors || [];
    if (!readers.length && !collectors.length) {
      readerBox.append(el("p", "note", "No local readers and no remote collectors are in use."));
    } else {
      if (readers.length) {
        readerBox.append(el("h4", "", "Local readers"));
        readerBox.append(buildTable(["Account", "Reader", "State", "Detail"],
          readers.map(reader => [reader.account, reader.reader, reader.state, reader.detail])));
      }
      if (collectors.length) {
        readerBox.append(el("h4", "", "Remote collectors"));
        readerBox.append(buildTable(["Account", "Host", "Last seen", "Version", "State"],
          collectors.map(collector => [collector.account, collector.host,
            whenText(collector.last_seen), collector.version || "unknown",
            collectorStateCell(collector.state)])));
      }
    }
    const alertBox = element("status-alerts");
    alertBox.replaceChildren();
    const alerts = state.alerts || {};
    const master = alerts.master !== false;
    alertBox.append(el("p", master ? "note" : "banner",
      master ? "Alerts are on for every service" : "Alerts are off for all services"));
    const offServices = alerts.services || [];
    if (!offServices.length) {
      alertBox.append(el("p", "note", "Every service is alerting."));
    } else {
      for (const service of offServices) {
        const line = el("p", "note");
        line.textContent = service.name + ": alerts are off " +
          (service.master_off ? "because the master switch is off for all services."
            : "for this service only.");
        alertBox.append(line);
      }
    }
    const problemBox = element("status-problems");
    problemBox.replaceChildren();
    const problems = state.problems || [];
    if (!problems.length) {
      problemBox.append(el("p", "note", "No warnings or errors since the daemon started."));
    } else {
      for (const problem of problems) {
        const line = el("p", "problem");
        line.append(el("strong", "", problem.level + ": "));
        line.append(document.createTextNode(problem.message));
        line.append(el("span", "note", " · " + whenText(problem.time) +
          (problem.count > 1 ? " · " + problem.count + " times" : "")));
        problemBox.append(line);
      }
    }
    element("status-updated").textContent = "Updated " + new Date().toLocaleTimeString();
  }

  // -- loading, locking, unlocking -----------------------------------------

  async function reload(poll = false) {
    const data = await request("/api/admin/sources");
    if (poll && busy) return;
    catalog = data.types; sources = data.sources; codexHere = data.codex_found !== false; renderList();
  }
  function lock() {
    for (const sourceId of [...codexTimers.keys()]) stopCodexPoll(sourceId);
    codexLogins.clear();
    csrfToken = ""; unlocked = false; sources = []; catalog = []; editing = null;
    ingestState = null; tokenReveal = null; displayState = null;
    demoState = null; applyRelease(null); applyDevices(null);
    ++demoReadVersion;
    // A setup unlock code must not survive a locked page.
    setupState = null; setupPrepared = null;
    element("setup-downloads").hidden = true; element("setup-unlock-code").textContent = "";
    element("setup-actions").hidden = false;
    element("setup-host").value = ""; element("setup-name").value = "";
    element("setup-wifi").checked = true; element("setup-wifi-warning").hidden = true;
    element("setup-wifi-label").classList.remove("wifi-off");
    for (const id of ["download-setup-script", "download-setup-handoff"]) {
      element(id).removeAttribute("href");
    }
    alertsState = null; masterOn = true; lastMasterOn = null;
    serviceAlertStates.clear(); serviceAlertDrafts.clear(); serviceAlertLoading.clear();
    statusState = null; configState = null; expanded.clear();
    logShown = LOG_STEP; element("log-lines").replaceChildren(); element("log-search").value = "";
    element("admin-token").value = ""; element("source-form").reset();
    element("source-list").replaceChildren(); element("source-fields").replaceChildren();
    // A token that was shown once must not stay in a page that is locked.
    element("remote-accounts").replaceChildren(); element("collector-info").replaceChildren();
    element("workspace").hidden = true; element("login-panel").hidden = false;
    element("logout").hidden = true; element("editor-modal").hidden = true; message("Configuration locked.");
  }
  async function unlock() {
    await reload();
    await loadIngest();
    await loadDemo();
    await loadDisplay();
    await loadAlerts();
    await loadPrestoSetup();
    element("source-type").replaceChildren(...catalog.map((type) => {
        const option = document.createElement("option"); option.value = type.id;
        option.textContent = type.name; return option;
      }));
    const planned = document.createElement("optgroup"); planned.label = "Planned — not implemented";
    for (const [id, name] of [["codex", "OpenAI / Codex subscription"], ["claude", "Claude subscription"],
      ["opencode_go", "OpenCode Go subscription"], ["ollama_cloud", "Ollama Cloud credits"]]) {
      if (catalog.some(type => type.id === id)) continue;
      const option = document.createElement("option"); option.textContent = name;
      option.disabled = true; planned.append(option);
    }
    element("source-type").append(planned);
    edit(); element("admin-token").value = ""; unlocked = true;
    element("login-panel").hidden = true; element("workspace").hidden = false;
    element("logout").hidden = false; message("Configuration unlocked. Login remembered for seven days.");
    showTab(tabFromHash() || readStoredTab() || "services");
    loadRelease();
  }

  // -- events ---------------------------------------------------------------

  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && dragging) { event.preventDefault(); finishDrag(true); }
  });
  element("source-list").addEventListener("pointermove", event => {
    if (!dragging || event.pointerId !== dragging.pointerId) return;
    dragging.x = event.clientX; dragging.y = event.clientY;
    if (!dragging.active && Math.abs(event.clientY - dragging.startY) > 5) {
      dragging.active = true; dragging.row.classList.add("dragging"); updateDrag();
    }
  });
  element("source-list").addEventListener("pointerup", event => {
    if (event.pointerId === dragging?.pointerId) finishDrag();
  });
  element("source-list").addEventListener("pointercancel", event => {
    if (event.pointerId === dragging?.pointerId) finishDrag(true);
  });
  element("source-list").addEventListener("lostpointercapture", () => { if (dragging) finishDrag(true); });
  element("tablist").addEventListener("keydown", event => {
    const tab = event.target.closest('[role="tab"]');
    if (!tab) return;
    if (event.key === "ArrowRight") { event.preventDefault(); moveTabFocus(tab.dataset.tab, 1); }
    else if (event.key === "ArrowLeft") { event.preventDefault(); moveTabFocus(tab.dataset.tab, -1); }
    else if (event.key === "Home") { event.preventDefault(); showTab("services"); element("tab-services").focus(); }
    else if (event.key === "End") { event.preventDefault(); showTab("settings"); element("tab-settings").focus(); }
  });
  for (const tab of TABS) {
    element("tab-" + tab).addEventListener("click", () => showTab(tab));
  }
  window.addEventListener("hashchange", () => {
    const name = tabFromHash();
    if (name && name !== activeTab) showTab(name, false);
  });
  element("login-form").addEventListener("submit", async (event) => {
    event.preventDefault(); if (busy) return;
    busy = true; element("unlock").disabled = true;
    try {
      const session = await request("/api/admin/session", "POST", undefined,
        element("admin-token").value.trim());
      csrfToken = session.csrf_token; element("admin-token").value = "";
      await unlock();
    } catch (error) { lock(); message(error.message, true); }
    finally { busy = false; element("unlock").disabled = false; }
    loadOpenTab();
  });
  element("logout").addEventListener("click", async () => {
    if (busy) return;
    busy = true;
    try { await request("/api/admin/session", "DELETE"); lock(); }
    catch (error) { message(error.message, true); }
    finally { busy = false; }
  });
  element("sign-out-everywhere").addEventListener("click", async () => {
    if (busy) return;
    if (!window.confirm("Sign every browser out of this page, this one too?")) return;
    busy = true;
    try {
      const result = await request("/api/admin/sessions", "DELETE");
      lock();
      message("Signed out of " + result.signed_out + " browser session" +
        (result.signed_out === 1 ? "" : "s") + ". Sign in again with the admin token.");
    } catch (error) { message(error.message, true); }
    finally { busy = false; }
  });
  element("ingest-enabled").addEventListener("change", async () => {
    if (busy) { renderIngest(); return; }
    busy = true;
    try {
      ingestState = await request("/api/admin/ingest", "PUT",
        {enabled: element("ingest-enabled").checked});
      message(element("ingest-enabled").checked ?
        "Remote reports accepted. Create a token for each account that will report, below." :
        "Remote reports refused. Existing tokens are kept.");
    } catch (error) { message(error.message, true); }
    // The account cards say whether remote reports are on, so they follow the switch.
    finally { busy = false; renderIngest(); renderList(); }
  });
  element("demo-enabled").addEventListener("change", () => setDemoEnabled(element("demo-enabled").checked));
  element("demo-callout-button").addEventListener("click", () => setDemoEnabled(true));
  element("demo-banner-off").addEventListener("click", () => setDemoEnabled(false));
  element("prepare-presto-setup").addEventListener("click", preparePrestoSetup);
  element("setup-wifi").addEventListener("change", renderPrestoSetup);
  element("copy-setup-code").addEventListener("click", copySetupCode);
  element("prepare-another-setup").addEventListener("click", prepareAnotherSetup);
  element("setup-host").addEventListener("input", showBareHostWarning);
  element("overflow-rows").addEventListener("change", async () => {
    if (busy) { renderDisplay(); return; }
    busy = true;
    const lines = Number(element("overflow-rows").value);
    try {
      displayState = await request("/api/admin/display", "PUT", {overflow_rows: lines});
      message("Home overflow strip: " + displayState.overflow_rows +
        " line(s) of names for services that do not fit.");
    } catch (error) { message(error.message, true); }
    finally { busy = false; renderDisplay(); }
  });
  for (const id of ["alert-master", "alert-warning", "alert-critical", "alert-sound",
    "alert-quiet", "alert-quiet-start", "alert-quiet-end", "alert-pop",
    "alert-mute-hours"]) {
    element(id).addEventListener("change", saveAlerts);
  }
  element("add-source").addEventListener("click", () => { if (!busy) { openEditor(); message(""); } });  element("close-editor").addEventListener("click", () => { if (!busy) closeEditor(); });
  element("source-type").addEventListener("change", () => {
    element("source-name").value = selectedType()?.name ?? "";
    element("api-key").value = ""; element("clear-key").checked = false; renderFields();
  });
  element("source-form").addEventListener("submit", (event) => {
    event.preventDefault(); saveSource();
  });
  // Saves the form and returns the saved source, or null when nothing was saved.
  // The Codex sign-in buttons in the form use it: a sign-in belongs to a saved
  // account, so pressing one saves first.
  async function saveSource({quiet = false} = {}) {
    if (busy) return null;
    const type = selectedType(), config = {};
    if (!type) { message("Restore the source module before saving.", true); return null; }
    for (const field of type.fields) {
      const input = element("field-" + field.key);
      config[field.key] = field.type === "int" ? Number(input.value)
        : field.type === "bool" ? input.checked : input.value;
    }
    const data = { type: type.id, name: element("source-name").value,
      enabled: element("source-enabled").checked, config };
    if (editing) data.revision = editing.revision;
    if (type.has_secret) {
      data.api_key = element("api-key").value;
      data.clear_key = element("clear-key").checked;
    }
    const created = !editing;
    busy = true; element("save-source").disabled = true;
    try {
      const result = await request("/api/admin/sources" + (editing ? "/" + editing.id : ""),
        editing ? "PUT" : "POST", data);
      element("api-key").value = ""; await reload();
      // A saved source closes the form, so the person is not left to scroll
      // back up to Close. Two cases keep it open: a new Codex account on a
      // machine that has Codex, whose sign-in buttons are in the form, and a
      // save made on the way to a sign-in, which carries on with the same form.
      const signInHere = type.id === "codex" && created && codexHere;
      if (quiet || signInHere) edit(result); else closeEditor();
      if (!quiet) {
        message(signInHere
          ? "Saved. Press Sign in with browser (or device code) below to connect Codex."
          : "Saved. Collection will update automatically.");
      }
      return result;
    } catch (error) { message(error.message, true); return null; }
    finally { busy = false; element("save-source").disabled = false; }
  }
  async function signInFromForm(flow) {
    const saved = await saveSource({quiet: true});
    if (saved) await startCodexLogin(saved, flow);
  }
  element("delete-source").addEventListener("click", async () => {
    if (!editing || busy || !window.confirm("Delete this source and its stored key? Past observations remain.")) return;
    busy = true;
    try {
      await request("/api/admin/sources/" + editing.id, "DELETE", {revision: editing.revision});
      await reload(); closeEditor(); message("Source deleted.");
    } catch (error) { message(error.message, true); }
    finally { busy = false; }
  });
  // The account list refreshes every ten seconds, as before. The alert
  // settings are read quietly with it: the master switch and the banners
  // stay current, and the form the reader is filling in is left alone.
  setInterval(() => {
    if (!unlocked || busy) return;
    reload(true).catch((error) => message(error.message, true));
    loadAlerts(true);
    loadDemo();
  }, 10000);
  document.addEventListener("visibilitychange", () => {
    if (unlocked && !busy && document.visibilityState === "visible") loadDemo();
  });
  // The status tab refreshes itself while it is open and the browser tab is in
  // the foreground. Nothing is fetched while another tab is showing.
  setInterval(() => {
    if (!unlocked || busy || activeTab !== "status") return;
    if (document.visibilityState !== "visible") return;
    refreshStatus();
  }, 10000);
  element("update-banner-open").addEventListener("click", () => {
    // The steps are under Daemon release on the Status tab; on that tab, go there.
    const onStatus = activeTab === "status";
    showTab("status");
    if (onStatus) element("status-release").scrollIntoView({ behavior: "smooth", block: "start" });
    else element("tab-status").focus();
  });
  element("update-banner-dismiss").addEventListener("click", () => {
    remember(DISMISS_KEY, updateRelease.latest);
    renderUpdateBanner();
  });
  element("collector-banner-open").addEventListener("click", openRemoteSettings);
  element("collector-banner-dismiss").addEventListener("click", () => {
    remember(COLLECTOR_DISMISS_KEY, collectorSignature(outdatedCollectors()));
    renderUpdateBanner();
  });
  element("device-banner-open").addEventListener("click", () => {
    showTab("status"); element("tab-status").focus();
  });
  element("device-banner-dismiss").addEventListener("click", () => {
    remember(DEVICE_DISMISS_KEY, deviceSignature());
    renderUpdateBanner();
  });
  // The daemon checks the registry about once a day, so a slow read of its
  // cached answer is enough to keep the banner current.
  setInterval(() => {
    if (unlocked && !busy && document.visibilityState === "visible") loadRelease();
  }, 60000);
  async function restoreLogin() {
    busy = true; element("unlock").disabled = true;
    try {
      const session = await request("/api/admin/session");
      csrfToken = session.csrf_token; await unlock();
    } catch (error) {
      lock();
      message(error.status === 401 ? "Enter the admin token shown at startup." : error.message,
        error.status !== 401);
    } finally { busy = false; element("unlock").disabled = false; }
    loadOpenTab();
  }
  restoreLogin();
  mountHelp();
  updateHelp(activeTab);
})();
