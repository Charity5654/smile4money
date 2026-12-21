import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sqlite3 from 'sqlite3';
import { SqliteMatchStore } from '../../src/store/sqlite-match-store.js';
import type { AdminAuditEntry } from '../../src/store/sqlite-match-store.js';
import { syncAdminAudit } from '../../src/services/admin-audit-sync.js';

let directory: string | undefined;

afterEach(async () => {
  if (directory) {
    await rm(directory, { recursive: true, force: true });
    directory = undefined;
  }
});

describe('admin action audit log', () => {
  it('persists entries append-only and resumes from the next chain index', async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'admin-audit-'));
    const databasePath = path.join(directory, 'match-store.db');
    const store = new SqliteMatchStore(databasePath);
    await store.initialize();

    await store.appendAdminAuditEntries([
      {
        auditIndex: 0,
        action: 'pause',
        caller: 'GADMIN',
        ledger: 120,
        timestamp: 1_700_000_000,
        params: '["incident"]',
      },
    ]);

    expect(await store.nextAdminAuditIndex()).toBe(1);
    expect(await store.getAdminAuditEntries()).toEqual([
      {
        auditIndex: 0,
        action: 'pause',
        caller: 'GADMIN',
        ledger: 120,
        timestamp: 1_700_000_000,
        params: '["incident"]',
      },
    ]);

    const db = new sqlite3.Database(databasePath);
    const run = (sql: string) =>
      new Promise<void>((resolve, reject) =>
        db.run(sql, (error) => (error ? reject(error) : resolve())),
      );
    try {
      await expect(
        run("UPDATE admin_action_audit SET action = 'unpause'"),
      ).rejects.toThrow('admin audit entries are immutable');
      await expect(run('DELETE FROM admin_action_audit')).rejects.toThrow(
        'admin audit entries are immutable',
      );
    } finally {
      await new Promise<void>((resolve, reject) =>
        db.close((error) => (error ? reject(error) : resolve())),
      );
      await store.close();
    }

    const reopened = new SqliteMatchStore(databasePath);
    await reopened.initialize();
    try {
      expect(await reopened.getAdminAuditEntries()).toHaveLength(1);
    } finally {
      await reopened.close();
    }
  });

  it('copies every on-chain page with stable audit indexes', async () => {
    const entries: AdminAuditEntry[] = [];
    const store = {
      nextAdminAuditIndex: async () => entries.length,
      appendAdminAuditEntries: async (
        page: readonly AdminAuditEntry[],
      ) => {
        entries.push(...page);
      },
    };
    const pages = [
      [
        {
          action: 'pause',
          caller: 'GADMIN',
          ledger: 120,
          timestamp: 1_700_000_000,
          params: '[]',
        },
        {
          action: 'oracle',
          caller: 'GADMIN',
          ledger: 121,
          timestamp: 1_700_000_005,
          params: '[]',
        },
      ],
      [],
    ];
    const chain = {
      getAdminAudit: async () => pages.shift() ?? [],
    };

    expect(await syncAdminAudit(store, chain)).toBe(2);
    expect(entries).toEqual([
      {
        auditIndex: 0,
        action: 'pause',
        caller: 'GADMIN',
        ledger: 120,
        timestamp: 1_700_000_000,
        params: '[]',
      },
      {
        auditIndex: 1,
        action: 'oracle',
        caller: 'GADMIN',
        ledger: 121,
        timestamp: 1_700_000_005,
        params: '[]',
      },
    ]);
  });
});
