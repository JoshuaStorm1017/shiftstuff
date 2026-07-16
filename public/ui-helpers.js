export function buildCollectionExportUrl(collectionKey, format, filters = {}) {
  const params = new URLSearchParams();
  if (collectionKey === "timeEntries") {
    for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value);
  }
  const query = params.size ? `?${params.toString()}` : "";
  return `/api/export/${encodeURIComponent(collectionKey)}.${encodeURIComponent(format)}${query}`;
}

export function rerenderPreservingControl(documentRef, target, renderer) {
  const selector = target.matches("[data-search]")
    ? "[data-search]"
    : target.matches("[data-activity-search]")
      ? "[data-activity-search]"
      : `[data-time-filter="${escapeCssAttribute(target.dataset.timeFilter || "")}"]`;
  const start = target.selectionStart;
  const end = target.selectionEnd;
  renderer();
  const replacement = documentRef.querySelector(selector);
  replacement?.focus({ preventScroll: true });
  if (replacement && start !== null && start !== undefined && end !== null && end !== undefined && typeof replacement.setSelectionRange === "function") {
    try {
      replacement.setSelectionRange(start, end);
    } catch {
      return replacement;
    }
  }
  return replacement;
}

function escapeCssAttribute(value) {
  return String(value).replace(/["\\]/g, "\\$&");
}
