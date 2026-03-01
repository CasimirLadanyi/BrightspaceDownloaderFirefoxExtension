/**
 * Brightspace Downloader – Content Script
 *
 * Injected into Brightspace pages. Provides helper functions that the
 * background script can call via messaging if needed, and detects
 * whether the current page is a Brightspace course page so the popup
 * can show appropriate UI.
 */

(() => {
  "use strict";

  /**
   * Detect if the current page is a Brightspace course page.
   */
  function isBrightspaceCoursePage() {
    const url = window.location.href;
    return /\/d2l\/(le\/content|home)\/\d+/.test(url);
  }

  /**
   * Extract course ID from current URL.
   */
  function getCourseId() {
    const match = window.location.href.match(/\/d2l\/(?:le\/content|home)\/(\d+)/);
    return match ? match[1] : null;
  }

  /**
   * Get the course name from the page if available.
   */
  function getCourseName() {
    // Try the page title or header
    const header = document.querySelector(".d2l-page-title, .d2l-heading, d2l-navigation-band");
    if (header) return header.textContent.trim();

    // Fallback to document title
    const title = document.title;
    if (title) return title.replace(/ - Brightspace$/i, "").trim();

    return "Unknown Course";
  }

  // Respond to messages from popup or background
  browser.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === "detectPage") {
      sendResponse({
        isBrightspace: isBrightspaceCoursePage(),
        courseId: getCourseId(),
        courseName: getCourseName(),
        url: window.location.href
      });
      return true;
    }
  });
})();
