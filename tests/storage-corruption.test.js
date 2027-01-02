import { describe, it, expect, beforeEach } from 'vitest';
import { CodeQStorage, normalizeSessions } from '../src/storage/db.js';

// Polyfill minimal localStorage for non-browser Node environments
if (typeof globalThis.localStorage === 'undefined') {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => store.get(key) || null,
    setItem: (key, val) => store.set(key, String(val)),
    removeItem: (key) => store.delete(key),
    clear: () => store.clear(),
  };
}

describe('Corrupt stored sessions', () => {
  beforeEach(() => {
    globalThis.localStorage.clear();
  });

  it('returns [] for a non-array backup instead of the parsed object', async () => {
    globalThis.localStorage.setItem('codeq_sessions_backup', '{}');
    const list = await new CodeQStorage().getAllSessions();
    expect(Array.isArray(list)).toBe(true);
    expect(list).toEqual([]);
  });

  it('drops corrupt/duplicate entries and normalises the rest', async () => {
    globalThis.localStorage.setItem('codeq_sessions_backup', JSON.stringify([
      null, 42, { id: 7 }, { title: 'no id' },
      { id: 'a', title: 5, turns: 'broken', updatedAt: 'not-a-date' },
      { id: 'a', title: 'duplicate id' },
      {
        id: 'b', title: 'ok', updatedAt: '2027-01-02T00:00:00.000Z',
        turns: [{ id: 't1', question: 'q', answer: 'a' }, null],
      },
    ]));
    const list = await new CodeQStorage().getAllSessions();
    expect(list.map((s) => s.id).sort()).toEqual(['a', 'b']);
    for (const session of list) {
      expect(typeof session.title).toBe('string');
      expect(Array.isArray(session.turns)).toBe(true);
      expect(Number.isNaN(Date.parse(session.updatedAt))).toBe(false);
    }
    expect(list.find((s) => s.id === 'b').turns).toHaveLength(1);
  });

  it('saving after corruption keeps the new session', async () => {
    globalThis.localStorage.setItem('codeq_sessions_backup', '"a string, not a list"');
    const storage = new CodeQStorage();
    await storage.saveSession({
      id: 'new', title: 't', turns: [],
      createdAt: '2027-01-02T00:00:00.000Z', updatedAt: '2027-01-02T00:00:00.000Z',
    });
    const list = await storage.getAllSessions();
    expect(list.map((s) => s.id)).toEqual(['new']);
  });

  it('normalizeSessions handles non-array input', () => {
    expect(normalizeSessions(null)).toEqual([]);
    expect(normalizeSessions('x')).toEqual([]);
    expect(normalizeSessions({})).toEqual([]);
  });
});
