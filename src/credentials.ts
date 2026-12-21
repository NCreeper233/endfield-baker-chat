/** Custom API credentials stay on this device and survive app restarts. */
export function getCredential(key: string) {
  const saved = localStorage.getItem(key);
  if (saved !== null) return saved;
  // Preserve credentials typed during the current session before this update.
  const previous = sessionStorage.getItem(key);
  if (previous !== null) {
    localStorage.setItem(key, previous);
    sessionStorage.removeItem(key);
  }
  return previous;
}

export function saveCredential(key: string, value: string) {
  localStorage.setItem(key, value);
  sessionStorage.removeItem(key);
}

export function clearCredential(key: string) {
  localStorage.removeItem(key);
  sessionStorage.removeItem(key);
}
