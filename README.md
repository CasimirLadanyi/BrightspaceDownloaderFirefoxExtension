# Brightspace Downloader – Firefox Extension

A Firefox extension that recursively crawls Brightspace course pages and lets you batch-download selected files.

## Features

- **Automatic crawling** – scans every module and topic in a Brightspace course
- **Tree view** – displays the course hierarchy (modules → sub-modules → files) with collapsible sections
- **Selective download** – check/uncheck individual files or entire folders
- **Rate limiting** – configurable delay between requests and downloads to avoid rate limits
- **Settings** – customise request delay, download delay, max crawl depth, and file type filters
- **Session-based auth** – uses your existing Brightspace login session (cookies); no credentials stored

## Installation (Temporary – for development / personal use)

Firefox allows you to load unsigned extensions temporarily. This is the simplest way to install the extension for personal use.

### Step-by-step

1. **Download / clone this repository** to your computer.

2. **Open Firefox** and navigate to:
   ```
   about:debugging#/runtime/this-firefox
   ```

3. Click **"Load Temporary Add-on…"**.

4. In the file picker, navigate into the `extension/` folder of this repository and select the **`manifest.json`** file.

5. The extension icon (a blue download arrow) will appear in your toolbar.

6. **Navigate to your Brightspace course page** (e.g. `https://brightspace.wur.nl/d2l/home/329328`).

7. **Click the extension icon** to open the popup.

8. Click **"🔍 Scan Course"** to crawl the course and discover all downloadable files.

9. Use the checkboxes to select the files you want, then click **"⬇️ Download Selected"**.

> **Note:** Temporary add-ons are removed when Firefox is closed. You'll need to reload the extension each time you restart Firefox.

### Permanent installation (unsigned)

If you want the extension to persist across browser restarts **without** signing it:

1. Open `about:config` in Firefox.
2. Set `xpinstall.signatures.required` to `false`.
   *(This option is only available in Firefox Developer Edition and Firefox Nightly.)*
3. Then install the extension via `about:addons` → gear icon → "Install Add-on From File…" and select a `.zip` of the `extension/` folder.

## Usage

### Scanning a course

1. Navigate to any page within your Brightspace course.
2. Click the Brightspace Downloader icon in the toolbar.
3. Click **Scan Course**. The extension will:
   - Fetch the Table of Contents
   - Visit each topic page to resolve download links
   - Build a file tree in the popup
4. Progress is shown in real time.

### Downloading files

- **Select All / Deselect All** buttons toggle every checkbox.
- Clicking a folder checkbox toggles all its children.
- Click **Download Selected** to start downloading.
- Files are saved to your browser's default download folder.

### Settings

Switch to the **Settings** tab to configure:

| Setting | Description | Default |
|---------|-------------|---------|
| Request delay | Pause between page requests (ms) | 500 |
| Download delay | Pause between file downloads (ms) | 300 |
| Max depth | Maximum crawl recursion depth | 10 |
| File types | Comma-separated list of file extensions to detect | `.pdf,.pptx,.docx,…` |

Settings are saved in browser local storage and persist between sessions.

## Project Structure

```
extension/
├── manifest.json            # Extension manifest (Manifest V2)
├── background/
│   └── background.js        # Crawling engine & download logic
├── content/
│   └── content.js           # Page detection helper (injected into Brightspace)
├── popup/
│   ├── popup.html           # Popup UI
│   ├── popup.css            # Popup styles
│   └── popup.js             # Popup controller (tree, settings, events)
└── icons/
    ├── icon-48.svg          # Toolbar icon (48×48)
    └── icon-96.svg          # High-DPI icon (96×96)
```

## Architecture

| Component | Role |
|-----------|------|
| **Background script** | Runs in a long-lived background context. Handles crawling (fetch with credentials), DOM parsing (DOMParser), and file downloads (browser.downloads API). |
| **Content script** | Injected into Brightspace pages. Detects whether the current page is a course page and reports back to the popup. |
| **Popup** | The user-facing UI. Sends messages to the background script to trigger crawling and downloading. Renders the file tree and handles settings. |

Communication uses `browser.runtime.sendMessage` / `browser.runtime.onMessage`.

## Permissions

| Permission | Why |
|------------|-----|
| `activeTab` | Read the URL of the currently active tab |
| `downloads` | Download files to the user's download folder |
| `storage` | Persist user settings |
| `*://brightspace.wur.nl/*` | Fetch course pages from Brightspace |
| `*://*.brightspace.com/*` | Support other Brightspace-hosted institutions |

## License

See [LICENSE](LICENSE) for details.
