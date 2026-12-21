import { describe, expect, it, vi } from "vitest";
import {
  ContractPauseMonitor,
  type ContractPauseLogger,
  type ContractPauseReader,
} from "../../src/services/contract-pause-monitor.js";

function createLogger(): ContractPauseLogger {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };
}

describe("ContractPauseMonitor", () => {
  it("alerts once when the contract becomes paused and logs recovery on unpause", async () => {
    const states = [false, true, true, false];
    const reader: ContractPauseReader = {
      isPaused: vi.fn(async () => states.shift() ?? false),
    };
    const monitorLogger = createLogger();
    const monitor = new ContractPauseMonitor(reader, monitorLogger);

    await monitor.check();
    await monitor.check();
    await monitor.check();
    await monitor.check();

    expect(monitorLogger.error).toHaveBeenCalledTimes(1);
    expect(monitorLogger.error).toHaveBeenCalledWith(
      {
        alert: "degraded",
        previous_state: "Active",
        contract_state: "Paused",
      },
      "contract_paused_alert",
    );
    expect(monitorLogger.info).toHaveBeenCalledWith(
      { previous_state: "Paused", contract_state: "Active" },
      "contract_unpaused",
    );
  });

  it("alerts if the first observed state is already paused", async () => {
    const monitorLogger = createLogger();
    const monitor = new ContractPauseMonitor(
      { isPaused: vi.fn().mockResolvedValue(true) },
      monitorLogger,
    );

    await monitor.check();

    expect(monitorLogger.error).toHaveBeenCalledWith(
      {
        alert: "degraded",
        previous_state: "unknown",
        contract_state: "Paused",
      },
      "contract_paused_alert",
    );
  });

  it("does not mistake a failed read for a state change", async () => {
    const monitorLogger = createLogger();
    const reader: ContractPauseReader = {
      isPaused: vi
        .fn()
        .mockRejectedValueOnce(new Error("RPC unavailable"))
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(true),
    };
    const monitor = new ContractPauseMonitor(reader, monitorLogger);

    await monitor.check();
    await monitor.check();
    await monitor.check();

    expect(monitorLogger.warn).toHaveBeenCalledTimes(1);
    expect(monitorLogger.error).toHaveBeenCalledTimes(1);
    expect(monitorLogger.info).toHaveBeenCalledWith(
      {},
      "contract_pause_state_read_recovered",
    );
  });
});
