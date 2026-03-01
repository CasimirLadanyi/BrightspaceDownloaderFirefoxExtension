/**
 * Brightspace Downloader – Background Script
 *
 * Responsibilities:
 *  • Crawl Brightspace course pages using fetch (with credentials)
 *  • Parse the DOM of each page to find modules, topics, and download links
 *  • Build a tree structure representing the course hierarchy
 *  • Download selected files via the browser.downloads API
 *
 * Communication:
 *  • Receives messages from popup.js (crawl, download, getSettings, saveSettings)
 *  • Sends progress updates back via runtime.sendMessage
 */

/* ------------------------------------------------------------------ */
/*  Settings helpers                                                   */
/* ------------------------------------------------------------------ */

const DEFAULT_SETTINGS = {
  requestDelay: 500,   // ms between page fetches
  downloadDelay: 300,  // ms between downloads
  maxDepth: 10,        // max recursion depth to prevent infinite loops
  fileTypes: [".pdf", ".pptx", ".ppt", ".docx", ".doc", ".xlsx", ".xls",
              ".zip", ".rar", ".7z", ".txt", ".csv", ".py", ".r", ".m",
              ".ipynb", ".jpg", ".jpeg", ".png", ".gif", ".mp4", ".mp3"]
};

async function loadSettings() {
  const data = await browser.storage.local.get("settings");
  return Object.assign({}, DEFAULT_SETTINGS, data.settings || {});
}

async function saveSettings(settings) {
  await browser.storage.local.set({ settings });
}

/* ------------------------------------------------------------------ */
/*  Logging                                                            */
/* ------------------------------------------------------------------ */

const MAX_LOG_ENTRIES = 500;

async function addLog(message) {
  const ts = new Date().toISOString();
  const entry = `[${ts}] ${message}`;
  try {
    const data = await browser.storage.local.get("extensionLog");
    const log = Array.isArray(data.extensionLog) ? data.extensionLog : [];
    log.push(entry);
    if (log.length > MAX_LOG_ENTRIES) log.splice(0, log.length - MAX_LOG_ENTRIES);
    await browser.storage.local.set({ extensionLog: log });
  } catch {
    // ignore storage errors
  }
}

async function clearLog() {
  await browser.storage.local.set({ extensionLog: [] });
}

async function getLog() {
  const data = await browser.storage.local.get("extensionLog");
  return Array.isArray(data.extensionLog) ? data.extensionLog : [];
}

/* ------------------------------------------------------------------ */
/*  Utility helpers                                                    */
/* ------------------------------------------------------------------ */

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Parse an HTML string into a Document object for DOM querying.
 */
function parseHTML(htmlString) {
  const parser = new DOMParser();
  return parser.parseFromString(htmlString, "text/html");
}

/**
 * Determine whether a URL belongs to the same Brightspace course.
 */
function isSameCoursePage(url, courseBaseUrl) {
  try {
    const u = new URL(url);
    const base = new URL(courseBaseUrl);
    return u.origin === base.origin && u.pathname.toLowerCase().startsWith(base.pathname.toLowerCase().split("/home")[0]);
  } catch {
    return false;
  }
}

/**
 * Extract the course org-unit ID from a Brightspace URL.
 * e.g. https://brightspace.wur.nl/d2l/le/content/329328/Home → "329328"
 */
function extractCourseId(url) {
  const match = url.match(/\/d2l\/(?:le\/content|home)\/(\d+)/);
  return match ? match[1] : null;
}

/**
 * Build a base URL for the course from a courseId and origin.
 */
function courseBaseUrl(origin, courseId) {
  return `${origin}/d2l/le/content/${courseId}`;
}

/* ------------------------------------------------------------------ */
/*  Crawling logic                                                     */
/* ------------------------------------------------------------------ */

/**
 * Fetch a page's HTML using the user's existing session cookies.
 */
async function fetchPage(url) {
  const response = await fetch(url, { credentials: "include" });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  return response.text();
}

/**
 * Parse the Table of Contents page and return a tree of modules/topics.
 *
 * Structure on Brightspace:
 *   <div class="d2l-collapsepane">
 *     <h2>Module Name</h2>
 *     <div class="d2l-collapsepane-content">
 *       … nested datalist items with <a class="d2l-link"> links …
 *     </div>
 *   </div>
 */
function parseTocPage(doc, origin, courseId) {
  const tree = [];
  const base = courseBaseUrl(origin, courseId);

  // Each top-level module is in a d2l-collapsepane
  const modules = doc.querySelectorAll(".d2l-collapsepane");
  for (const mod of modules) {
    const heading = mod.querySelector("h2");
    const moduleName = heading ? heading.textContent.trim() : "Unnamed Module";

    const node = { name: moduleName, type: "module", children: [] };

    // Look for sub-module headers (d2l-linkheading-link) inside this module
    const contentPane = mod.querySelector(".d2l-collapsepane-content");
    if (!contentPane) { tree.push(node); continue; }

    // Collect all datalist items in this module
    const items = contentPane.querySelectorAll(".d2l-datalist-item");
    let currentSubModule = null;

    for (const item of items) {
      // Check if this item is a sub-module header
      const subHeading = item.querySelector(".d2l-linkheading-link");
      if (subHeading) {
        currentSubModule = { name: subHeading.textContent.trim(), type: "module", children: [] };
        node.children.push(currentSubModule);
        continue;
      }

      // Otherwise, it's a content link (topic)
      const link = item.querySelector("a.d2l-link");
      if (!link) continue;

      const href = link.getAttribute("href");
      const title = link.getAttribute("title") || "";
      const name = link.textContent.trim();

      if (!href) continue;
      const fullUrl = href.startsWith("http") ? href : `${origin}${href}`;

      // Determine if this looks like a downloadable file from the title hint
      const isFile = /[–\-]\s*(PDF|PowerPoint|Word|Excel|File)/i.test(title);

      const topicNode = {
        name: name,
        type: isFile ? "file" : "topic",
        url: fullUrl,
        title: title
      };

      if (currentSubModule) {
        currentSubModule.children.push(topicNode);
      } else {
        node.children.push(topicNode);
      }
    }

    tree.push(node);
  }

  return tree;
}

/**
 * Visit a single content/topic page and attempt to find a direct download link.
 *
 * Download links on Brightspace take several forms:
 *  1. /d2l/le/content/{orgUnit}/topics/files/download/{topicId}/DirectFileTopicDownload
 *  2. A data-download-url attribute on an element
 *  3. An OnLoad(...) JavaScript call containing orgUnitId and topicId
 *  4. An <a> or <iframe> pointing directly to a file with a known extension
 *  5. A viewContent URL that itself serves the file
 */
function extractDownloadLink(doc, origin, courseId) {
  // Pattern 1: explicit download anchor
  const downloadAnchors = doc.querySelectorAll("a[href*='/topics/files/download/']");
  for (const a of downloadAnchors) {
    const href = a.getAttribute("href");
    if (href) return href.startsWith("http") ? href : `${origin}${href}`;
  }

  // Pattern 2: Brightspace document viewer has a data-download-url or button
  const viewerEl = doc.querySelector("[data-download-url]");
  if (viewerEl) {
    const dl = viewerEl.getAttribute("data-download-url");
    if (dl) return dl.startsWith("http") ? dl : `${origin}${dl}`;
  }

  // Pattern 3: JavaScript-driven download – look for OnLoad parameters
  const scripts = doc.querySelectorAll("script");
  for (const s of scripts) {
    const text = s.textContent;
    // Match the pattern: .OnLoad(orgUnitId, topicId, ...)
    const m = text.match(/OnLoad\s*\(\s*(\d+)\s*,\s*(\d+)/);
    if (m) {
      const orgUnit = m[1];
      const topicId = m[2];
      return `${origin}/d2l/le/content/${orgUnit}/topics/files/download/${topicId}/DirectFileTopicDownload`;
    }
    // Match: topicId parameter in various Brightspace JS calls
    const m2 = text.match(/['"](\/d2l\/le\/content\/\d+\/topics\/files\/download\/\d+\/DirectFileTopicDownload)['"]/);
    if (m2) return `${origin}${m2[1]}`;
  }

  // Pattern 4: direct file link (anchor or iframe pointing to a known file extension)
  const fileExtRe = /\.(pdf|pptx?|docx?|xlsx?|zip|rar|7z|txt|csv|py|r|m|ipynb|jpe?g|png|gif|mp4|mp3)(\?.*)?$/i;
  const allLinks = doc.querySelectorAll("a[href], iframe[src]");
  for (const el of allLinks) {
    const href = el.getAttribute("href") || el.getAttribute("src");
    if (href && fileExtRe.test(href.split("?")[0])) {
      return href.startsWith("http") ? href : `${origin}${href}`;
    }
  }

  // Pattern 5: viewContent redirect — some Brightspace pages wrap the file in
  // a viewer; the canonical download link is on the page as a query-string param
  for (const s of scripts) {
    const text = s.textContent;
    const m3 = text.match(/['"](\/content\/[^'"]+\.(?:pdf|pptx?|docx?|xlsx?|zip|rar|7z|txt|csv|py|r|m|ipynb|jpe?g|png|gif|mp4|mp3))['"]/i);
    if (m3) return `${origin}${m3[1]}`;
  }

  return null;
}

/**
 * Extract a filename hint from the page.
 */
function extractFileName(doc) {
  // Try breadcrumb
  const breadcrumb = doc.querySelector("d2l-breadcrumb-current-page");
  if (breadcrumb) {
    const text = breadcrumb.getAttribute("text");
    if (text) return text.trim();
  }
  // Try page title
  const title = doc.querySelector("title");
  if (title) return title.textContent.trim();
  return null;
}

/**
 * Main crawl function.
 * Starts from the Table of Contents page, builds a tree, then visits
 * each topic page to resolve download links.
 */
async function crawlCourse(tabUrl) {
  const settings = await loadSettings();
  const origin = new URL(tabUrl).origin;
  const courseId = extractCourseId(tabUrl);
  if (!courseId) throw new Error("Could not determine course ID from URL");

  await clearLog();
  const tocUrl = `${origin}/d2l/le/content/${courseId}/Home`;

  // Step 1: Fetch and parse the Table of Contents
  sendProgress("Fetching Table of Contents…");
  const tocHtml = await fetchPage(tocUrl);
  const tocDoc = parseHTML(tocHtml);
  const tree = parseTocPage(tocDoc, origin, courseId);

  // Step 2: For each topic node, visit the page to resolve download links
  let visited = new Set();
  let totalTopics = 0;
  let processedTopics = 0;
  let resolvedFiles = 0;

  // Count total topics
  function countTopics(nodes) {
    for (const n of nodes) {
      if (n.type === "topic" || n.type === "file") totalTopics++;
      if (n.children) countTopics(n.children);
    }
  }
  countTopics(tree);
  addLog(`Found ${tree.length} top-level module(s), ${totalTopics} topic(s) to scan.`);

  async function resolveNode(node, depth) {
    if (depth > settings.maxDepth) return;

    if ((node.type === "topic" || node.type === "file") && node.url) {
      if (visited.has(node.url)) return;
      visited.add(node.url);

      processedTopics++;
      sendProgress(`Scanning page ${processedTopics}/${totalTopics}: ${node.name}`);

      try {
        await sleep(settings.requestDelay);
        const html = await fetchPage(node.url);
        const doc = parseHTML(html);

        const dlLink = extractDownloadLink(doc, origin, courseId);
        if (dlLink) {
          node.downloadUrl = dlLink;
          node.type = "file";
          resolvedFiles++;
          addLog(`Resolved download link for: ${node.name}`);
          // Try to get a better filename
          const fname = extractFileName(doc);
          if (fname) node.fileName = fname;
        } else {
          addLog(`No download link found for: ${node.name} (${node.url})`);
        }
      } catch (err) {
        node.error = err.message;
        addLog(`Error scanning ${node.name}: ${err.message}`);
      }
    }

    if (node.children) {
      for (const child of node.children) {
        await resolveNode(child, depth + 1);
      }
    }
  }

  for (const moduleNode of tree) {
    await resolveNode(moduleNode, 0);
  }

  sendProgress(`Crawl complete. Resolved ${resolvedFiles}/${totalTopics} download link(s).`);
  return tree;
}

/* ------------------------------------------------------------------ */
/*  Download logic                                                     */
/* ------------------------------------------------------------------ */

/**
 * Download a list of files sequentially, respecting the configured delay.
 */
async function downloadFiles(files) {
  const settings = await loadSettings();
  let completed = 0;

  for (const file of files) {
    if (!file.downloadUrl) continue;

    sendProgress(`Downloading ${completed + 1}/${files.length}: ${file.name}`);

    try {
      await browser.downloads.download({
        url: file.downloadUrl,
        filename: file.fileName || undefined,
        saveAs: false
      });
    } catch (err) {
      sendProgress(`Failed to download ${file.name}: ${err.message}`);
    }

    completed++;
    if (completed < files.length) {
      await sleep(settings.downloadDelay);
    }
  }

  sendProgress(`Downloaded ${completed} file(s).`);
}

/* ------------------------------------------------------------------ */
/*  Message handling                                                   */
/* ------------------------------------------------------------------ */

function sendProgress(message) {
  addLog(message);
  browser.runtime.sendMessage({ type: "progress", message }).catch(() => {});
}

browser.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  switch (msg.type) {
    case "crawl":
      crawlCourse(msg.tabUrl).then(tree => {
        sendResponse({ success: true, tree });
      }).catch(err => {
        sendResponse({ success: false, error: err.message });
      });
      return true; // async response

    case "download":
      downloadFiles(msg.files).then(() => {
        sendResponse({ success: true });
      }).catch(err => {
        sendResponse({ success: false, error: err.message });
      });
      return true;

    case "getSettings":
      loadSettings().then(s => sendResponse(s));
      return true;

    case "saveSettings":
      saveSettings(msg.settings).then(() => sendResponse({ success: true }));
      return true;

    case "getLogs":
      getLog().then(log => sendResponse({ log }));
      return true;

    case "clearLogs":
      clearLog().then(() => sendResponse({ success: true }));
      return true;

    default:
      break;
  }
});
