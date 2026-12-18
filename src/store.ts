/** localStorage that never throws: it can be blocked in private mode or a sandboxed frame. */
export const store = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string) {
    try {
      localStorage.setItem(key, value);
    } catch {
      // Nothing to do: the value just won't be remembered.
    }
  },
};
