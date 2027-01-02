/**
 * IndexedDB Storage Layer with LocalStorage Fallback
 * Provides persistent local storage for sessions, history, and bookmarks.
 */

const DB_NAME = 'CodeQ_Storage';
const DB_VERSION = 1;
const STORE_SESSIONS = 'sessions';
const STORE_BOOKMARKS = 'bookmarks';

/**
 * Normalises one stored session, or returns null when it cannot be used.
 * Stored data can be corrupt (older app versions, manual edits, partial
 * writes, imported backups): a non-array backup, null entries, a missing
 * id, a non-string title or a non-array `turns` used to crash the session
 * store on startup (e.g. `sessions.unshift is not a function`,
 * `session.title.toLowerCase is not a function`) or silently lose saves.
 * Every session handed to the app therefore has a string id/title, an
 * array of well-formed turns and parseable timestamps.
 */
function normalizeTurn(turn) {
  if (!turn || typeof turn !== 'object') return null;
  return {
    ...turn,
    id: typeof turn.id === 'string' && turn.id ? turn.id : 'turn_' + Math.random().toString(36).substring(2, 9),
    question: typeof turn.question === 'string' ? turn.question : '',
    answer: typeof turn.answer === 'string' ? turn.answer : '',
    isFavorite: Boolean(turn.isFavorite),
  };
}

function normalizeSession(session) {
  if (!session || typeof session !== 'object' || typeof session.id !== 'string' || !session.id) {
    return null;
  }
  const validDate = (value) =>
    typeof value === 'string' && !Number.isNaN(Date.parse(value))
      ? value
      : new Date(0).toISOString();
  return {
    ...session,
    title: typeof session.title === 'string' && session.title ? session.title : 'محادثة برمجية جديدة',
    createdAt: validDate(session.createdAt),
    updatedAt: validDate(session.updatedAt),
    turns: Array.isArray(session.turns)
      ? session.turns.map(normalizeTurn).filter(Boolean)
      : [],
  };
}

/** Normalises a stored session list: non-arrays become [], corrupt and
 *  duplicate-id entries are dropped, the rest are made well-formed. */
export function normalizeSessions(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const sessions = [];
  for (const raw of value) {
    const session = normalizeSession(raw);
    if (!session || seen.has(session.id)) continue;
    seen.add(session.id);
    sessions.push(session);
  }
  return sessions;
}

export class CodeQStorage {
  constructor() {
    this.db = null;
    this.isIndexedDBAvailable = typeof indexedDB !== 'undefined';
  }

  async init() {
    if (!this.isIndexedDBAvailable) return;
    if (this.db) return this.db;

    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains(STORE_SESSIONS)) {
          const sessionStore = db.createObjectStore(STORE_SESSIONS, { keyPath: 'id' });
          sessionStore.createIndex('updatedAt', 'updatedAt', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_BOOKMARKS)) {
          const bookmarkStore = db.createObjectStore(STORE_BOOKMARKS, { keyPath: 'id' });
          bookmarkStore.createIndex('createdAt', 'createdAt', { unique: false });
        }
      };

      request.onsuccess = (event) => {
        this.db = event.target.result;
        resolve(this.db);
      };

      request.onerror = (event) => {
        console.warn('IndexedDB error, falling back to localStorage:', event.target.error);
        resolve(null);
      };
    });
  }

  // --- Session Methods ---

  async getAllSessions() {
    await this.init();
    if (this.db) {
      return new Promise((resolve) => {
        const transaction = this.db.transaction([STORE_SESSIONS], 'readonly');
        const store = transaction.objectStore(STORE_SESSIONS);
        const request = store.getAll();

        request.onsuccess = () => {
          const list = normalizeSessions(request.result);
          list.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
          resolve(list);
        };
        request.onerror = () => resolve(this.getFallbackSessions());
      });
    }
    return this.getFallbackSessions();
  }

  async saveSession(session) {
    await this.init();
    if (this.db) {
      return new Promise((resolve) => {
        const transaction = this.db.transaction([STORE_SESSIONS], 'readwrite');
        const store = transaction.objectStore(STORE_SESSIONS);
        const request = store.put(session);

        request.onsuccess = () => {
          this.syncFallbackSession(session);
          resolve(session);
        };
        request.onerror = () => {
          this.syncFallbackSession(session);
          resolve(session);
        };
      });
    }
    this.syncFallbackSession(session);
    return session;
  }

  async deleteSession(sessionId) {
    await this.init();
    if (this.db) {
      return new Promise((resolve) => {
        const transaction = this.db.transaction([STORE_SESSIONS], 'readwrite');
        const store = transaction.objectStore(STORE_SESSIONS);
        store.delete(sessionId);
        transaction.oncomplete = () => {
          this.deleteFallbackSession(sessionId);
          resolve(true);
        };
      });
    }
    this.deleteFallbackSession(sessionId);
    return true;
  }

  async clearAll() {
    await this.init();
    if (this.db) {
      const transaction = this.db.transaction([STORE_SESSIONS, STORE_BOOKMARKS], 'readwrite');
      transaction.objectStore(STORE_SESSIONS).clear();
      transaction.objectStore(STORE_BOOKMARKS).clear();
    }
    localStorage.removeItem('codeq_sessions_backup');
    localStorage.removeItem('codeq_bookmarks_backup');
  }

  // --- LocalStorage Fallback Helpers ---

  getFallbackSessions() {
    try {
      const data = localStorage.getItem('codeq_sessions_backup');
      return data ? normalizeSessions(JSON.parse(data)) : [];
    } catch {
      return [];
    }
  }

  syncFallbackSession(session) {
    try {
      const list = this.getFallbackSessions();
      const idx = list.findIndex(s => s.id === session.id);
      if (idx >= 0) {
        list[idx] = session;
      } else {
        list.unshift(session);
      }
      localStorage.setItem('codeq_sessions_backup', JSON.stringify(list.slice(0, 50)));
    } catch (e) {
      console.warn('LocalStorage quota or sync error:', e);
    }
  }

  deleteFallbackSession(sessionId) {
    try {
      const list = this.getFallbackSessions().filter(s => s.id !== sessionId);
      localStorage.setItem('codeq_sessions_backup', JSON.stringify(list));
    } catch {}
  }
}
