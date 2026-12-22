/** The name a person reads under, remembered in this browser. */
const KEY = "aasms-reader-name";
const EVENT = "aasms-reader-name";

export function readerName(): string {
  try {
    return window.localStorage.getItem(KEY) ?? "";
  } catch {
    return "";
  }
}

export function setReaderName(name: string): void {
  try {
    window.localStorage.setItem(KEY, name);
    window.dispatchEvent(new Event(EVENT));
  } catch {
    // Private windows may refuse storage: the name is then typed again next time
  }
}

export function subscribeReaderName(onChange: () => void): () => void {
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}
