/**
 * U+2800 BRAILLE PATTERN BLANK: renders as empty space but, unlike a normal
 * space, isn't trimmed away, so `[⠀](url)` stays a valid (invisible-text) link.
 */
export const BLANK_LINK_TEXT = "⠀";

/**
 * `[⠀](url)`. Parentheses in the URL (`clip (1).mp4`, `clip (edited).mp4`) are
 * percent-encoded: same object, but no markdown parser can mistake one for the
 * end of the link.
 */
export function markdownLink(url: string): string {
  return `[${BLANK_LINK_TEXT}](${url.replace(/\(/g, "%28").replace(/\)/g, "%29")})`;
}

/** Copies text; resolves false when the browser refuses (e.g. the window isn't focused). */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return legacyCopy(text);
  }
}

/** execCommand fallback for browsers without async clipboard access (it still needs a focused page). */
function legacyCopy(text: string): boolean {
  if (typeof document === "undefined" || !document.hasFocus()) return false;
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    area.remove();
  }
}
