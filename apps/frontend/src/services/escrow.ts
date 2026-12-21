import {
  Address,
  Contract,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import type { MatchData } from '../components/MatchStatus';

export const API_VERSION = 'v1';
export const apiBasePath = `/api/${API_VERSION}`;

export function escrowRpcUrl(networkPassphrase: string) {
  if (networkPassphrase === Networks.TESTNET) return 'https://soroban-testnet.stellar.org';
  if (networkPassphrase === Networks.PUBLIC) return 'https://soroban-mainnet.stellar.org';
  throw new Error('Unsupported Stellar network');
}
export function escrowServer(networkPassphrase: string) {
  return new rpc.Server(escrowRpcUrl(networkPassphrase));
}

export interface CustodialWalletConfig {
  /** Pre-approved custodial address that signs on behalf of the player. */
  custodialAddress: string;
  /** Whether the custodial address has been pre-approved by the escrow contract. */
  preApproved: boolean;
}

export interface EscrowCallOptions {
  /** Optional custodial wallet configuration for players without private keys. */
  custodial?: CustodialWalletConfig;
}

export function isCustodialWallet(address: string, custodial?: CustodialWalletConfig): boolean {
  return Boolean(custodial?.preApproved && custodial.custodialAddress === address);
}

export async function buildEscrowCall(
  address: string,
  contractId: string,
  networkPassphrase: string,
  method: string,
  args: xdr.ScVal[],
  options: EscrowCallOptions = {},
) {
  if (!contractId) throw new Error('No escrow contract configured');
  const server = escrowServer(networkPassphrase);
  const custodial = options.custodial;
  if (custodial && !custodial.preApproved) {
    throw new Error('Custodial wallet address is not pre-approved for escrow operations');
  }
  const sourceAddress = isCustodialWallet(address, custodial)
    ? custodial!.custodialAddress
    : address;
  const source = await server.getAccount(sourceAddress);
  const tx = new TransactionBuilder(source, { fee: '100', networkPassphrase })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(120)
    .build();
  return (await server.prepareTransaction(tx)).toXDR();
}

export async function submitCustodialEscrowCall(
  address: string,
  contractId: string,
  networkPassphrase: string,
  method: string,
  args: xdr.ScVal[],
  custodial: CustodialWalletConfig,
): Promise<string> {
  if (!custodial.preApproved) {
    throw new Error('Custodial wallet address is not pre-approved for escrow operations');
  }
  const unsignedXdr = await buildEscrowCall(
    address,
    contractId,
    networkPassphrase,
    method,
    args,
    { custodial },
  );
  const response = await fetch(`${apiBasePath}/escrow/custodial/submit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      address,
      custodialAddress: custodial.custodialAddress,
      contractId,
      method,
      transaction: unsignedXdr,
    }),
  });
  if (!response.ok) throw new Error('Custodial escrow submission failed');
  const data = (await response.json()) as { txHash?: string };
  if (!data.txHash) throw new Error('Custodial escrow submission returned no transaction hash');
  return data.txHash;
}
export async function fetchMatchStatus(
  id: string,
  contractId: string,
  passphrase: string,
  address: string | null,
  custodial?: CustodialWalletConfig,
): Promise<MatchData> {
  if (!address) throw new Error('Connect wallet to load match details');
  if (!/^\d+$/.test(id) || !contractId) throw new Error('Invalid match ID or escrow configuration');
  if (custodial && !custodial.preApproved) {
    throw new Error('Custodial wallet address is not pre-approved for escrow operations');
  }
  const server = escrowServer(passphrase);
  const sourceAddress = isCustodialWallet(address, custodial)
    ? custodial!.custodialAddress
    : address;
  const source = await server.getAccount(sourceAddress);
  const tx = new TransactionBuilder(source, { fee: '100', networkPassphrase: passphrase })
    .addOperation(
      new Contract(contractId).call('get_match', nativeToScVal(BigInt(id), { type: 'u64' })),
    )
    .setTimeout(30)
    .build();
  const result = await server.simulateTransaction(tx);
  if ('error' in result || !result.result) throw new Error('Could not load match');
  const raw = scValToNative(result.result.retval);
  const enumName = (value: unknown) => (Array.isArray(value) ? String(value[0]) : String(value));
  const winnerValue =
    raw.winner ??
    (Array.isArray(raw.pending_winner) && raw.pending_winner[0] === 'Some'
      ? raw.pending_winner[1]
      : undefined);
  const winner = winnerValue ? enumName(winnerValue) : undefined;
  return {
    id,
    state: enumName(raw.state) as MatchData['state'],
    player1: raw.player1,
    player2: raw.player2,
    stakeAmount: String(raw.stake_amount),
    token: raw.token,
    platform: enumName(raw.platform) === 'Lichess' ? 'lichess' : 'chesscom',
    gameId: raw.game_id,
    winner: ['Player1', 'Player2', 'Draw'].includes(winner ?? '')
      ? (winner as MatchData['winner'])
      : undefined,
    player1Deposited: raw.player1_deposited,
    player2Deposited: raw.player2_deposited,
    pendingResultLedger: Number(raw.pending_result_ledger ?? 0),
    currentLedger: result.latestLedger,
  };
}
export const addressValue = (address: string) => new Address(address).toScVal();

export async function fetchCustodialWallets(address: string): Promise<CustodialWalletConfig[]> {
  const response = await fetch(
    `${apiBasePath}/wallets/custodial?address=${encodeURIComponent(address)}`,
  );
  if (!response.ok) throw new Error('Could not load custodial wallets');
  const data = (await response.json()) as { wallets?: CustodialWalletConfig[] };
  return data.wallets ?? [];
}
