export function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text);
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    // Outside a native modal the document is inert, including fallback textareas.
    const previous = document.activeElement;
    (previous?.closest("dialog[open]") ?? document.body).appendChild(ta);
    try {
      ta.select();
      return document.execCommand("copy") ? Promise.resolve() : Promise.reject();
    } finally {
      ta.remove();
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
    }
  } catch {
    return Promise.reject();
  }
}
