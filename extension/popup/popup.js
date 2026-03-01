/**
 * Brightspace Downloader – Popup Script
 *
 * Controls the extension popup UI:
 *  • Tab switching (Files / Settings)
 *  • Triggering a crawl and rendering the file tree
 *  • Checkbox selection (select all / deselect all / parent toggles children)
 *  • Downloading selected files
 *  • Persisting and loading settings
 */

"use strict";

/* ------------------------------------------------------------------ */
/*  DOM references                                                     */
/* ------------------------------------------------------------------ */

const elNotBrightspace = document.getElementById("notBrightspace");
const elMainContent    = document.getElementById("mainContent");

const btnCrawl         = document.getElementById("btnCrawl");
const btnSelectAll     = document.getElementById("btnSelectAll");
const btnDeselectAll   = document.getElementById("btnDeselectAll");
const btnDownload      = document.getElementById("btnDownload");

const elProgressBar    = document.getElementById("progressBar");
const elProgressText   = document.getElementById("progressText");
const elProgressFill   = document.getElementById("progressFill");
const elTreeContainer  = document.getElementById("treeContainer");

const elRequestDelay   = document.getElementById("requestDelay");
const elDownloadDelay  = document.getElementById("downloadDelay");
const elMaxDepth       = document.getElementById("maxDepth");
const elFileTypes      = document.getElementById("fileTypes");
const btnSaveSettings  = document.getElementById("btnSaveSettings");
const btnResetSettings = document.getElementById("btnResetSettings");

const elLogContainer   = document.getElementById("logContainer");
const btnClearLogs     = document.getElementById("btnClearLogs");
const btnRefreshLogs   = document.getElementById("btnRefreshLogs");

/* ------------------------------------------------------------------ */
/*  State                                                              */
/* ------------------------------------------------------------------ */

let courseTree = null;   // tree returned from crawl
let currentTabUrl = "";  // the active tab's URL

/* ------------------------------------------------------------------ */
/*  Tab switching                                                      */
/* ------------------------------------------------------------------ */

document.querySelectorAll(".tab").forEach(tab => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach(t => t.classList.remove("active"));
    document.querySelectorAll(".tab-content").forEach(tc => tc.classList.remove("active"));
    tab.classList.add("active");
    document.getElementById(`tab-${tab.dataset.tab}`).classList.add("active");
  });
});

/* ------------------------------------------------------------------ */
/*  Detect Brightspace page                                            */
/* ------------------------------------------------------------------ */

async function detectPage() {
  try {
    const tabs = await browser.tabs.query({ active: true, currentWindow: true });
    const tab = tabs[0];
    if (!tab) return;

    currentTabUrl = tab.url || "";

    // Check if URL looks like a Brightspace course page
    if (/\/d2l\/(le\/content|home)\/\d+/.test(currentTabUrl)) {
      elNotBrightspace.classList.add("hidden");
      elMainContent.classList.remove("hidden");
    } else {
      elNotBrightspace.classList.remove("hidden");
      elMainContent.classList.add("hidden");
    }
  } catch {
    elNotBrightspace.classList.remove("hidden");
    elMainContent.classList.add("hidden");
  }
}

/* ------------------------------------------------------------------ */
/*  Crawl                                                              */
/* ------------------------------------------------------------------ */

btnCrawl.addEventListener("click", async () => {
  btnCrawl.disabled = true;
  elProgressBar.classList.remove("hidden");
  elProgressText.textContent = "Starting scan…";
  elProgressFill.style.width = "0%";
  elTreeContainer.innerHTML = '<p class="placeholder">Scanning…</p>';

  try {
    const response = await browser.runtime.sendMessage({
      type: "crawl",
      tabUrl: currentTabUrl
    });

    if (response.success) {
      courseTree = response.tree;
      renderTree(courseTree);
      btnSelectAll.disabled = false;
      btnDeselectAll.disabled = false;
      btnDownload.disabled = false;
    } else {
      elTreeContainer.innerHTML = `<p class="placeholder" style="color:#c00;">Error: ${escapeHtml(response.error)}</p>`;
    }
  } catch (err) {
    elTreeContainer.innerHTML = `<p class="placeholder" style="color:#c00;">Error: ${escapeHtml(err.message)}</p>`;
  }

  elProgressBar.classList.add("hidden");
  btnCrawl.disabled = false;
});

/* ------------------------------------------------------------------ */
/*  Progress listener                                                  */
/* ------------------------------------------------------------------ */

browser.runtime.onMessage.addListener((msg) => {
  if (msg.type === "progress") {
    elProgressText.textContent = msg.message;
    // Animate the progress bar indeterminately
    const current = parseFloat(elProgressFill.style.width) || 0;
    if (current < 90) {
      elProgressFill.style.width = `${current + 3}%`;
    }
  }
});

/* ------------------------------------------------------------------ */
/*  Tree rendering                                                     */
/* ------------------------------------------------------------------ */

/**
 * Render the full course tree into the container.
 */
function renderTree(tree) {
  elTreeContainer.innerHTML = "";
  if (!tree || tree.length === 0) {
    elTreeContainer.innerHTML = '<p class="placeholder">No content found.</p>';
    return;
  }
  const ul = buildTreeDOM(tree);
  elTreeContainer.appendChild(ul);
}

/**
 * Recursively build a <ul> tree from the data model.
 */
function buildTreeDOM(nodes) {
  const ul = document.createElement("ul");
  ul.className = "tree-node";

  for (const node of nodes) {
    const li = document.createElement("li");
    const itemDiv = document.createElement("div");
    itemDiv.className = "tree-item";

    const hasChildren = node.children && node.children.length > 0;
    const isFile = node.type === "file";
    const hasDownloadUrl = isFile && !!node.downloadUrl;

    // Toggle button
    const toggle = document.createElement("button");
    toggle.className = hasChildren ? "tree-toggle" : "tree-toggle leaf";
    toggle.textContent = hasChildren ? "▼" : "";
    toggle.setAttribute("aria-label", hasChildren ? "Collapse" : "");
    itemDiv.appendChild(toggle);

    // Checkbox
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.className = "tree-checkbox";
    cb.checked = false;
    cb.dataset.downloadUrl = node.downloadUrl || "";
    cb.dataset.url = node.url || "";
    cb.dataset.name = node.name || "";
    cb.dataset.fileName = node.fileName || "";
    cb.dataset.isFile = isFile ? "true" : "false";
    itemDiv.appendChild(cb);

    // Icon
    const icon = document.createElement("span");
    icon.className = "tree-icon";
    if (hasChildren) {
      icon.textContent = "📁";
    } else if (hasDownloadUrl) {
      icon.textContent = "📄";
    } else if (isFile) {
      icon.textContent = "📎";
    } else if (node.error) {
      icon.textContent = "⚠️";
    } else {
      icon.textContent = "🔗";
    }
    itemDiv.appendChild(icon);

    // Label
    const label = document.createElement("span");
    label.className = "tree-label";
    if (hasDownloadUrl) label.classList.add("file-label");
    if (!hasDownloadUrl && isFile) label.classList.add("unresolved-label");
    if (node.error) label.classList.add("error-label");
    label.textContent = node.name || "Untitled";
    if (node.error) label.title = node.error;
    itemDiv.appendChild(label);

    li.appendChild(itemDiv);

    // Children
    if (hasChildren) {
      const childUl = buildTreeDOM(node.children);
      childUl.className = "tree-children";
      li.appendChild(childUl);

      // Toggle collapse/expand
      toggle.addEventListener("click", () => {
        const isCollapsed = childUl.classList.toggle("collapsed");
        toggle.textContent = isCollapsed ? "▶" : "▼";
      });

      // Parent checkbox toggles all child checkboxes
      cb.addEventListener("change", () => {
        childUl.querySelectorAll(".tree-checkbox").forEach(childCb => {
          childCb.checked = cb.checked;
        });
      });
    }

    ul.appendChild(li);
  }

  return ul;
}

/* ------------------------------------------------------------------ */
/*  Select all / Deselect all                                          */
/* ------------------------------------------------------------------ */

btnSelectAll.addEventListener("click", () => {
  elTreeContainer.querySelectorAll(".tree-checkbox").forEach(cb => cb.checked = true);
});

btnDeselectAll.addEventListener("click", () => {
  elTreeContainer.querySelectorAll(".tree-checkbox").forEach(cb => cb.checked = false);
});

/* ------------------------------------------------------------------ */
/*  Download                                                           */
/* ------------------------------------------------------------------ */

btnDownload.addEventListener("click", async () => {
  const files = [];
  elTreeContainer.querySelectorAll('.tree-checkbox[data-is-file="true"]').forEach(cb => {
    const downloadUrl = cb.dataset.downloadUrl || cb.dataset.url;
    if (cb.checked && downloadUrl) {
      files.push({
        name: cb.dataset.name,
        fileName: cb.dataset.fileName || undefined,
        downloadUrl: downloadUrl
      });
    }
  });

  if (files.length === 0) {
    elProgressBar.classList.remove("hidden");
    elProgressText.textContent = "No files selected.";
    setTimeout(() => elProgressBar.classList.add("hidden"), 2000);
    return;
  }

  btnDownload.disabled = true;
  elProgressBar.classList.remove("hidden");
  elProgressText.textContent = `Downloading ${files.length} file(s)…`;
  elProgressFill.style.width = "0%";

  try {
    await browser.runtime.sendMessage({ type: "download", files });
  } catch (err) {
    elProgressText.textContent = `Download error: ${err.message}`;
  }

  elProgressFill.style.width = "100%";
  btnDownload.disabled = false;
  setTimeout(() => elProgressBar.classList.add("hidden"), 3000);
});

/* ------------------------------------------------------------------ */
/*  Settings                                                           */
/* ------------------------------------------------------------------ */

async function loadSettingsUI() {
  const settings = await browser.runtime.sendMessage({ type: "getSettings" });
  if (settings) {
    elRequestDelay.value = settings.requestDelay ?? 500;
    elDownloadDelay.value = settings.downloadDelay ?? 300;
    elMaxDepth.value = settings.maxDepth ?? 10;
    if (settings.fileTypes) {
      elFileTypes.value = settings.fileTypes.join(",");
    }
  }
}

btnSaveSettings.addEventListener("click", async () => {
  const settings = {
    requestDelay: parseInt(elRequestDelay.value, 10) || 500,
    downloadDelay: parseInt(elDownloadDelay.value, 10) || 300,
    maxDepth: parseInt(elMaxDepth.value, 10) || 10,
    fileTypes: elFileTypes.value.split(",").map(s => s.trim()).filter(Boolean)
  };

  await browser.runtime.sendMessage({ type: "saveSettings", settings });
  btnSaveSettings.textContent = "✓ Saved";
  setTimeout(() => { btnSaveSettings.textContent = "Save Settings"; }, 1500);
});

btnResetSettings.addEventListener("click", async () => {
  elRequestDelay.value = 500;
  elDownloadDelay.value = 300;
  elMaxDepth.value = 10;
  // Reload the default file types from the background script
  const defaults = await browser.runtime.sendMessage({ type: "getSettings" });
  elFileTypes.value = (defaults.fileTypes || []).join(",");
});

/* ------------------------------------------------------------------ */
/*  Logs                                                               */
/* ------------------------------------------------------------------ */

async function loadLogs() {
  try {
    const response = await browser.runtime.sendMessage({ type: "getLogs" });
    if (response && response.log) {
      renderLogs(response.log);
    }
  } catch {
    // ignore
  }
}

function renderLogs(logEntries) {
  if (!elLogContainer) return;
  if (logEntries.length === 0) {
    elLogContainer.textContent = "No log entries yet.";
    return;
  }
  elLogContainer.textContent = logEntries.join("\n");
  elLogContainer.scrollTop = elLogContainer.scrollHeight;
}

// Refresh logs whenever the Logs tab is opened
document.querySelectorAll(".tab").forEach(tab => {
  if (tab.dataset.tab === "logs") {
    tab.addEventListener("click", loadLogs);
  }
});

if (btnClearLogs) {
  btnClearLogs.addEventListener("click", async () => {
    await browser.runtime.sendMessage({ type: "clearLogs" });
    renderLogs([]);
  });
}

if (btnRefreshLogs) {
  btnRefreshLogs.addEventListener("click", loadLogs);
}

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

/* ------------------------------------------------------------------ */
/*  Init                                                               */
/* ------------------------------------------------------------------ */

detectPage();
loadSettingsUI();
