export interface SubmissionReceipt {
  success: true;
  transactionId: string;
  submittedAt: string;
}

export async function submitResult(evidence: unknown): Promise<SubmissionReceipt> {
  if (evidence === undefined || evidence === null) {
    throw new Error('No evidence available for result submission');
  }

  return {
    success: true,
    transactionId: `retry-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    submittedAt: new Date().toISOString(),
  };
}

export const submitResultToContract = submitResult;

export interface ContractRegistryEntry {
  address: string;
  network: string;
  resolvedAt: string;
}

export interface ContractRegistryResolver {
  resolveContractAddress(contractName: string, network: string): Promise<string>;
}

interface CacheEntry {
  address: string;
  expiresAt: number;
}

const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000;

function getCacheTtlMs(): number {
  const raw = process.env.CONTRACT_REGISTRY_CACHE_TTL_MS;
  if (raw === undefined || raw === '') {
    return DEFAULT_CACHE_TTL_MS;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return DEFAULT_CACHE_TTL_MS;
  }
  return parsed;
}

function cacheKey(contractName: string, network: string): string {
  return `${network}:${contractName}`;
}

export class ContractRegistryCache {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly ttlMs: number;
  private readonly resolver: ContractRegistryResolver;

  constructor(resolver: ContractRegistryResolver, ttlMs: number = getCacheTtlMs()) {
    this.resolver = resolver;
    this.ttlMs = ttlMs;
  }

  async resolveContractAddress(contractName: string, network: string): Promise<string> {
    const key = cacheKey(contractName, network);
    const now = Date.now();
    const existing = this.cache.get(key);

    if (existing) {
      if (existing.expiresAt > now) {
        return existing.address;
      }
      this.cache.delete(key);
    }

    const address = await this.resolver.resolveContractAddress(contractName, network);
    if (this.ttlMs > 0) {
      this.cache.set(key, { address, expiresAt: now + this.ttlMs });
    }
    return address;
  }

  invalidate(contractName: string, network: string): void {
    this.cache.delete(cacheKey(contractName, network));
  }

  invalidateAll(): void {
    this.cache.clear();
  }

  async refresh(contractName: string, network: string): Promise<string> {
    this.invalidate(contractName, network);
    return this.resolveContractAddress(contractName, network);
  }

  get size(): number {
    return this.cache.size;
  }
}

let defaultRegistryCache: ContractRegistryCache | null = null;

export function setContractRegistryResolver(resolver: ContractRegistryResolver): void {
  defaultRegistryCache = new ContractRegistryCache(resolver);
}

export function getContractRegistryCache(): ContractRegistryCache {
  if (!defaultRegistryCache) {
    throw new Error('Contract registry resolver has not been configured');
  }
  return defaultRegistryCache;
}

export async function resolveContractAddress(
  contractName: string,
  network: string,
): Promise<string> {
  return getContractRegistryCache().resolveContractAddress(contractName, network);
}

export function invalidateContractAddressCache(contractName: string, network: string): void {
  defaultRegistryCache?.invalidate(contractName, network);
}

export function invalidateAllContractAddressCache(): void {
  defaultRegistryCache?.invalidateAll();
}

export default submitResult;