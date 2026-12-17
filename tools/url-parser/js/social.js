/**
 * Instagram & Threads detection, encrypted /share/ resolve, and tracking cleanup
 */
import { state } from "./state.js";
import { showToast } from "./utils.js";
import { updateUrlDisplays, parseUrl } from "./url-core.js";

const META_TRACKING_PARAMS = [
  "igsh",
  "igshid",
  "ig_rid",
  "_r",
  "_d",
  "eep",
  "fbclid",
  "mibextid",
  "xmt",
  "rdid",
  "share_id",
  "s",
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  "utm_id",
];

let awaitingResolvedShare = false;
let lastAutoOpenedShare = "";

function hostMatches(hostname, domains) {
  return domains.some(
    (domain) => hostname === domain || hostname.endsWith("." + domain),
  );
}

export function isInstagramUrl(url) {
  if (!url) return false;
  return hostMatches(url.hostname.toLowerCase(), [
    "instagram.com",
    "instagr.am",
  ]);
}

export function isThreadsUrl(url) {
  if (!url) return false;
  return hostMatches(url.hostname.toLowerCase(), [
    "threads.net",
    "threads.com",
  ]);
}

export function isMetaSocialUrl(url) {
  return isInstagramUrl(url) || isThreadsUrl(url);
}

/** Encrypted share short-links: /share/TOKEN, /share/p/TOKEN, /share/reel/TOKEN */
export function isEncryptedShareUrl(url) {
  if (!url || !isMetaSocialUrl(url)) return false;
  const parts = url.pathname.split("/").filter(Boolean);
  return parts[0] === "share" && parts.length >= 2 && Boolean(parts[1]);
}

export function getMetaSocialLabel(url) {
  if (isInstagramUrl(url)) return "Instagram";
  if (isThreadsUrl(url)) return "Threads";
  return "";
}

export function hasMetaTrackingParams(url) {
  if (!url) return false;
  return META_TRACKING_PARAMS.some((param) => url.searchParams.has(param));
}

function shouldKeepImgIndex() {
  const checkbox = document.getElementById("keepImgIndex");
  return !checkbox || checkbox.checked;
}

function updateImgIndexOption() {
  const option = document.getElementById("keepImgIndexOption");
  if (!option) return;

  const isIg = isInstagramUrl(state.currentUrlObj);
  const hasImgIndex =
    isIg &&
    !isEncryptedShareUrl(state.currentUrlObj) &&
    state.currentUrlObj.searchParams.has("img_index");
  option.style.display = hasImgIndex ? "flex" : "none";

  if (hasImgIndex) {
    const checkbox = document.getElementById("keepImgIndex");
    if (checkbox && checkbox.dataset.initialized !== "1") {
      checkbox.checked = true;
      checkbox.dataset.initialized = "1";
    }
  }
}

function updateResolveUi() {
  const encrypted = isEncryptedShareUrl(state.currentUrlObj);
  const resolveBtn = document.getElementById("resolveMetaBtn");
  const openBtn = document.getElementById("metaOpenBtn");
  const cleanBtn = document.getElementById("cleanMetaBtn");

  if (resolveBtn) {
    resolveBtn.style.display = encrypted ? "inline-flex" : "none";
  }
  if (openBtn) {
    openBtn.style.display = encrypted ? "none" : "inline-flex";
  }
  if (cleanBtn && encrypted) {
    cleanBtn.style.display = "none";
  }
}

export function handleMetaSocialUrl() {
  const card = document.getElementById("metaSocialCard");
  if (!card) return;

  if (isMetaSocialUrl(state.currentUrlObj)) {
    card.style.display = "block";
    const platform = getMetaSocialLabel(state.currentUrlObj);
    const encrypted = isEncryptedShareUrl(state.currentUrlObj);
    card.dataset.platform = platform.toLowerCase();
    card.dataset.encrypted = encrypted ? "1" : "0";

    const title = document.getElementById("metaSocialTitle");
    if (title) {
      const enTitle = encrypted
        ? `${platform} Encrypted Share`
        : `${platform} Link Cleaner`;
      const zhTitle = encrypted
        ? `${platform} 加密分享連結`
        : `${platform} 連結清理`;
      title.setAttribute("data-en", enTitle);
      title.setAttribute("data-zh-Hant", zhTitle);
      title.textContent = enTitle;
    }

    const hint = document.getElementById("metaSocialHint");
    if (hint) {
      let en;
      let zh;
      if (encrypted) {
        en =
          "Lazy mode: tab opens automatically → copy the redirected URL → come back (auto-clean)";
        zh =
          "懶人模式：自動開新分頁 → 複製轉址後網址 → 回來即可（自動清理）";
      } else if (platform === "Instagram") {
        en =
          "Detected Instagram link — tracking auto-stripped (img_index kept by default)";
        zh =
          "偵測到 Instagram 連結 — 自動清除追蹤（預設保留 img_index）";
      } else {
        en = "Detected Threads link — tracking auto-stripped";
        zh = "偵測到 Threads 連結 — 自動清除追蹤";
      }
      hint.setAttribute("data-en", en);
      hint.setAttribute("data-zh-Hant", zh);
      hint.textContent = en;
    }

    updateImgIndexOption();
    updateMetaCleanButtonVisibility();
    updateResolveUi();

    // Lazy: auto-open encrypted /share/ once (deduped across debounce re-parses)
    if (encrypted) {
      const href = state.currentUrlObj.href;
      if (href !== lastAutoOpenedShare) {
        lastAutoOpenedShare = href;
        setTimeout(() => openEncryptedShareOnce({ quiet: false }), 350);
      }
    } else if (hasMetaTrackingParams(state.currentUrlObj)) {
      // Lazy: strip tracking as soon as a normal IG/Threads URL is parsed
      cleanMetaSocialUrl({ silent: true });
    }

    if (window.updateLocale) {
      window.updateLocale(localStorage.getItem("playground-locale") || "en");
    }
  } else {
    card.style.display = "none";
    card.dataset.platform = "";
    card.dataset.encrypted = "0";
    const option = document.getElementById("keepImgIndexOption");
    if (option) option.style.display = "none";
    const resolveBtn = document.getElementById("resolveMetaBtn");
    if (resolveBtn) resolveBtn.style.display = "none";
  }
}

export function updateMetaCleanButtonVisibility() {
  const btn = document.getElementById("cleanMetaBtn");
  if (!btn || !isMetaSocialUrl(state.currentUrlObj)) return;
  if (isEncryptedShareUrl(state.currentUrlObj)) {
    btn.style.display = "none";
    return;
  }
  btn.style.display = hasMetaTrackingParams(state.currentUrlObj)
    ? "inline-flex"
    : "none";
}

/**
 * Open encrypted /share/ link once so Meta can redirect to the real post URL.
 * On return focus, try clipboard for the resolved URL and auto-clean.
 */
export function openEncryptedShareOnce({ quiet = false } = {}) {
  if (!state.currentUrlObj || !isEncryptedShareUrl(state.currentUrlObj)) return;

  awaitingResolvedShare = true;
  lastAutoOpenedShare = state.currentUrlObj.href;
  const popup = window.open(
    state.currentUrlObj.href,
    "_blank",
    "noopener,noreferrer",
  );

  if (!quiet) {
    const locale = localStorage.getItem("playground-locale") || "en";
    const isZh = locale === "zh-HK" || locale === "zh-Hant";
    showToast(
      popup
        ? isZh
          ? "已開啟 — 轉址後複製網址，回到此頁就好"
          : "Opened — copy redirected URL, then come back"
        : isZh
          ? "彈出視窗被擋，請按「再開一次」"
          : "Popup blocked — tap Open once again",
      popup ? "info" : "error",
    );
  }
}

function stripTrackingFromUrlObj(urlObj) {
  const keepImgIndex = shouldKeepImgIndex();
  const preservedImgIndex = keepImgIndex
    ? urlObj.searchParams.get("img_index")
    : null;

  META_TRACKING_PARAMS.forEach((param) => {
    urlObj.searchParams.delete(param);
  });

  if (!keepImgIndex) {
    urlObj.searchParams.delete("img_index");
  } else if (
    preservedImgIndex !== null &&
    !urlObj.searchParams.has("img_index")
  ) {
    urlObj.searchParams.set("img_index", preservedImgIndex);
  }

  return urlObj;
}

export function cleanMetaSocialUrl({ silent = false } = {}) {
  if (!state.currentUrlObj || !isMetaSocialUrl(state.currentUrlObj)) return;
  if (isEncryptedShareUrl(state.currentUrlObj)) return;

  const before = state.currentUrlObj.href;
  stripTrackingFromUrlObj(state.currentUrlObj);
  if (state.currentUrlObj.href === before) return;

  updateUrlDisplays();
  window.dispatchEvent(new CustomEvent("params-updated"));
  updateMetaCleanButtonVisibility();
  updateImgIndexOption();

  if (silent) return;

  const btn = document.getElementById("cleanMetaBtn");
  if (!btn) return;
  const originalText = btn.textContent;
  const currentLocale = localStorage.getItem("playground-locale") || "en";
  btn.textContent =
    currentLocale === "zh-HK" || currentLocale === "zh-Hant"
      ? "已清理!"
      : "Cleaned!";
  setTimeout(() => (btn.textContent = originalText), 2000);
}

function tryParseResolvedShareText(text) {
  if (!text || !text.trim()) return false;

  let raw = text.trim();
  if (!/^https?:\/\//i.test(raw) && !raw.startsWith("//")) {
    if (raw.includes(".") && !raw.includes(" ")) raw = "https://" + raw;
  }

  let url;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }

  if (!isMetaSocialUrl(url) || isEncryptedShareUrl(url)) return false;

  stripTrackingFromUrlObj(url);
  document.getElementById("urlInput").value = url.href;
  parseUrl(true);

  const locale = localStorage.getItem("playground-locale") || "en";
  const isZh = locale === "zh-HK" || locale === "zh-Hant";
  showToast(
    isZh ? "已還原並清除追蹤參數" : "Resolved and tracking removed",
    "success",
  );
  return true;
}

async function onWindowFocusAfterResolve() {
  if (!awaitingResolvedShare) return;

  try {
    const text = await navigator.clipboard.readText();
    if (tryParseResolvedShareText(text)) {
      awaitingResolvedShare = false;
    }
  } catch {
    // Clipboard permission may be denied; user can paste manually
  }
}

export function initShareResolveListeners() {
  window.addEventListener("focus", () => {
    onWindowFocusAfterResolve();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      onWindowFocusAfterResolve();
    }
  });
}
