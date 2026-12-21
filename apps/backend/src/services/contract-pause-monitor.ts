import {
  Account,
  BASE_FEE,
  Contract,
  Keypair,
  TransactionBuilder,
  rpc,
  scValToNative,
} from "@stellar/stellar-sdk";
import logger from "../logger.js";

const DEFAULT_INTERVAL_MS = 15_000;

export interface ContractPauseReader {
  isPaused(): Promise<boolean>;
}

export interface ContractPauseLogger {
  info: (context: object, message: string) => void;
  warn: (context: object, message: string) => void;
  error: (context: object, message: string) => void;
}

export function createContractPauseReader(config: {
  rpcUrl: string;
  contractId: string;
  networkPassphrase: string;
}): ContractPauseReader {
  const server = new rpc.Server(config.rpcUrl, {
    allowHttp: config.rpcUrl.startsWith("http://"),
    timeout: 10_000,
  });
  const contract = new Contract(config.contractId);

  return {
    async isPaused(): Promise<boolean> {
      const source = new Account(Keypair.random().publicKey(), "0");
      const transaction = new TransactionBuilder(source, {
        fee: BASE_FEE,
        networkPassphrase: config.networkPassphrase,
      })
        .addOperation(contract.call("is_paused"))
        .setTimeout(30)
        .build();
      const simulation = await server.simulateTransaction(transaction);
      if (!rpc.Api.isSimulationSuccess(simulation) || !simulation.result) {
        throw new Error("Escrow pause-state lookup failed");
      }

      const paused = scValToNative(simulation.result.retval);
      if (typeof paused !== "boolean") {
        throw new Error("Escrow pause-state lookup returned an invalid value");
      }
      return paused;
    },
  };
}

export class ContractPauseMonitor {
  private lastPaused: boolean | undefined;
  private readFailureActive = false;

  constructor(
    private readonly reader: ContractPauseReader,
    private readonly monitorLogger: ContractPauseLogger = logger,
  ) {}

  async check(): Promise<void> {
    let paused: boolean;
    try {
      paused = await this.reader.isPaused();
    } catch (error) {
      if (!this.readFailureActive) {
        this.readFailureActive = true;
        this.monitorLogger.warn(
          { error },
          "contract_pause_state_read_failed",
        );
      }
      return;
    }

    if (this.readFailureActive) {
      this.readFailureActive = false;
      this.monitorLogger.info({}, "contract_pause_state_read_recovered");
    }

    if (paused === this.lastPaused) return;

    const previousState =
      this.lastPaused === undefined
        ? "unknown"
        : this.lastPaused
          ? "Paused"
          : "Active";
    this.lastPaused = paused;

    if (paused) {
      this.monitorLogger.error(
        {
          alert: "degraded",
          previous_state: previousState,
          contract_state: "Paused",
        },
        "contract_paused_alert",
      );
    } else if (previousState === "Paused") {
      this.monitorLogger.info(
        { previous_state: "Paused", contract_state: "Active" },
        "contract_unpaused",
      );
    }
  }
}

export function startContractPauseMonitor(
  reader: ContractPauseReader,
  intervalMs = DEFAULT_INTERVAL_MS,
  monitorLogger: ContractPauseLogger = logger,
): () => Promise<void> {
  if (!Number.isSafeInteger(intervalMs) || intervalMs <= 0) {
    throw new Error(
      "Contract pause monitor interval must be a positive integer",
    );
  }

  const monitor = new ContractPauseMonitor(reader, monitorLogger);
  let inFlight: Promise<void> | undefined;
  const check = () => {
    if (inFlight) return;
    inFlight = monitor.check().finally(() => {
      inFlight = undefined;
    });
  };

  check();
  const timer = setInterval(check, intervalMs);
  timer.unref();
  return async () => {
    clearInterval(timer);
    await inFlight;
  };
}
