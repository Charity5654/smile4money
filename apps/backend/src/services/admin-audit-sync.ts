import type { AdminAuditEntry } from "../store/sqlite-match-store.js";
import type { ChainAdminAuditEntry } from "./oracle-submit.js";
import logger from "../logger.js";

const AUDIT_PAGE_SIZE = 50;

export interface AdminAuditReader {
  getAdminAudit(start: number, limit: number): Promise<ChainAdminAuditEntry[]>;
}

export interface AdminAuditWriter {
  nextAdminAuditIndex(): Promise<number>;
  appendAdminAuditEntries(entries: readonly AdminAuditEntry[]): Promise<void>;
}

export async function syncAdminAudit(
  store: AdminAuditWriter,
  chain: AdminAuditReader,
): Promise<number> {
  let start = await store.nextAdminAuditIndex();
  let appended = 0;

  while (true) {
    const page = await chain.getAdminAudit(start, AUDIT_PAGE_SIZE);
    if (page.length > AUDIT_PAGE_SIZE) {
      throw new Error("Escrow admin audit returned an oversized page");
    }
    if (page.length === 0) return appended;

    await store.appendAdminAuditEntries(
      page.map((entry, offset) => ({
        ...entry,
        auditIndex: start + offset,
      })),
    );
    start += page.length;
    appended += page.length;
    if (page.length < AUDIT_PAGE_SIZE) return appended;
  }
}

export function startAdminAuditSync(
  store: AdminAuditWriter,
  chain: AdminAuditReader,
  intervalMs = 15_000,
): () => Promise<void> {
  let inFlight: Promise<void> | undefined;
  const sync = () => {
    if (inFlight) return;
    inFlight = syncAdminAudit(store, chain)
      .then((count) => {
        if (count > 0) {
          logger.info(
            { count },
            "admin_audit_entries_persisted",
          );
        }
      })
      .catch((error) =>
        logger.error({ error }, "admin_audit_sync_failed"),
      )
      .finally(() => {
        inFlight = undefined;
      });
  };
  sync();
  const timer = setInterval(sync, intervalMs);
  timer.unref();
  return async () => {
    clearInterval(timer);
    await inFlight;
  };
}
