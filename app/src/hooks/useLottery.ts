import { useCallback, useEffect, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { Program, AnchorProvider, type Idl } from "@coral-xyz/anchor";
import { PublicKey } from "@solana/web3.js";
import { getAccount } from "@solana/spl-token";
import type { LottoToken } from "../lotto_token_types";
import idlJson from "../lotto_token.json";
import {
  CONFIG_PDA,
  VAULT_PDA,
  TOKEN_2022_PROGRAM_ID,
  getLotteryPda,
  getUserEntryPda,
} from "../constants";

export interface ConfigState {
  authority: PublicKey;
  feeBps: number;
  timelockSeconds: number;
  paused: boolean;
  lastRoundEnd: number;
  currentRound: number;
  resolveDelay: number;
  pendingFeeBps: number | null;
  pendingTimelockSeconds: number | null;
  pendingTimestamp: number;
}

export interface LotteryState {
  round: number;
  startTime: number;
  snapshotSubmitted: boolean;
  merkleRoot: number[];
  resolved: boolean;
  randomness: number[];
  prizeClaimed: boolean;
  winner: PublicKey;
  prizeAmount: number;
}

export interface UserEntryState {
  user: PublicKey;
  round: number;
  baseEntries: number;
  bonusEntries: number;
}

export interface LotteryData {
  config: ConfigState | null;
  lottery: LotteryState | null;
  userEntry: UserEntryState | null;
  vaultBalance: number;
  userTokenBalance: number;
  loading: boolean;
  error: string | null;
  program: Program<LottoToken> | null;
  refresh: () => void;
}

export function useLottery(): LotteryData {
  const { connection } = useConnection();
  const wallet = useWallet();

  const [config, setConfig] = useState<ConfigState | null>(null);
  const [lottery, setLottery] = useState<LotteryState | null>(null);
  const [userEntry, setUserEntry] = useState<UserEntryState | null>(null);
  const [vaultBalance, setVaultBalance] = useState(0);
  const [userTokenBalance, setUserTokenBalance] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [program, setProgram] = useState<Program<LottoToken> | null>(null);
  const [tick, setTick] = useState(0);

  const refresh = useCallback(() => setTick((t) => t + 1), []);

  // Build program when wallet connects
  useEffect(() => {
    if (!wallet.publicKey) {
      setProgram(null);
      return;
    }
    const provider = new AnchorProvider(
      connection,
      wallet as never,
      { commitment: "confirmed" }
    );
    const prog = new Program(idlJson as Idl, provider) as unknown as Program<LottoToken>;
    setProgram(prog);
  }, [connection, wallet.publicKey]);

  // Fetch on-chain data
  useEffect(() => {
    if (!program) return;

    let cancelled = false;

    async function fetchAll() {
      if (!program) return;
      setLoading(true);
      setError(null);
      try {
        // Fetch config
        const configAccount = await (program.account as never as {
          config: { fetch: (pda: PublicKey) => Promise<ConfigState> }
        }).config.fetch(CONFIG_PDA) as ConfigState;

        if (cancelled) return;
        setConfig({
          authority: configAccount.authority,
          feeBps: configAccount.feeBps,
          timelockSeconds: Number((configAccount.timelockSeconds as unknown as { toNumber: () => number }).toNumber?.() ?? configAccount.timelockSeconds),
          paused: configAccount.paused,
          lastRoundEnd: Number((configAccount.lastRoundEnd as unknown as { toNumber: () => number }).toNumber?.() ?? configAccount.lastRoundEnd),
          currentRound: Number((configAccount.currentRound as unknown as { toNumber: () => number }).toNumber?.() ?? configAccount.currentRound),
          resolveDelay: Number((configAccount.resolveDelay as unknown as { toNumber: () => number }).toNumber?.() ?? configAccount.resolveDelay),
          pendingFeeBps: configAccount.pendingFeeBps ?? null,
          pendingTimelockSeconds: configAccount.pendingTimelockSeconds
            ? Number((configAccount.pendingTimelockSeconds as unknown as { toNumber: () => number }).toNumber?.() ?? configAccount.pendingTimelockSeconds)
            : null,
          pendingTimestamp: Number((configAccount.pendingTimestamp as unknown as { toNumber: () => number }).toNumber?.() ?? configAccount.pendingTimestamp),
        });

        const currentRound = Number((configAccount.currentRound as unknown as { toNumber: () => number }).toNumber?.() ?? configAccount.currentRound);

        // Fetch lottery state
        const lotteryPda = getLotteryPda(currentRound);
        try {
          const lotteryAccount = await (program.account as never as {
            lotteryState: { fetch: (pda: PublicKey) => Promise<LotteryState> }
          }).lotteryState.fetch(lotteryPda) as LotteryState;

          if (!cancelled) {
            setLottery({
              round: Number((lotteryAccount.round as unknown as { toNumber: () => number }).toNumber?.() ?? lotteryAccount.round),
              startTime: Number((lotteryAccount.startTime as unknown as { toNumber: () => number }).toNumber?.() ?? lotteryAccount.startTime),
              snapshotSubmitted: lotteryAccount.snapshotSubmitted,
              merkleRoot: lotteryAccount.merkleRoot,
              resolved: lotteryAccount.resolved,
              randomness: lotteryAccount.randomness,
              prizeClaimed: lotteryAccount.prizeClaimed,
              winner: lotteryAccount.winner,
              prizeAmount: Number((lotteryAccount.prizeAmount as unknown as { toNumber: () => number }).toNumber?.() ?? lotteryAccount.prizeAmount),
            });
          }
        } catch {
          if (!cancelled) setLottery(null);
        }

        // Fetch vault token balance
        try {
          const vaultAccount = await getAccount(connection, VAULT_PDA, "confirmed", TOKEN_2022_PROGRAM_ID);
          if (!cancelled) setVaultBalance(Number(vaultAccount.amount));
        } catch {
          if (!cancelled) setVaultBalance(0);
        }

        // Fetch user-specific data
        if (wallet.publicKey) {
          // User token balance
          const { getAssociatedTokenAddressSync } = await import("@solana/spl-token");
          const { MINT_PDA } = await import("../constants");
          const userAta = getAssociatedTokenAddressSync(
            MINT_PDA,
            wallet.publicKey,
            false,
            TOKEN_2022_PROGRAM_ID
          );
          try {
            const tokenAccount = await getAccount(connection, userAta, "confirmed", TOKEN_2022_PROGRAM_ID);
            if (!cancelled) setUserTokenBalance(Number(tokenAccount.amount));
          } catch {
            if (!cancelled) setUserTokenBalance(0);
          }

          // User entry
          try {
            const userEntryPda = getUserEntryPda(currentRound, wallet.publicKey);
            const entryAccount = await (program.account as never as {
              userEntry: { fetch: (pda: PublicKey) => Promise<UserEntryState> }
            }).userEntry.fetch(userEntryPda) as UserEntryState;

            if (!cancelled) {
              setUserEntry({
                user: entryAccount.user,
                round: Number((entryAccount.round as unknown as { toNumber: () => number }).toNumber?.() ?? entryAccount.round),
                baseEntries: Number((entryAccount.baseEntries as unknown as { toNumber: () => number }).toNumber?.() ?? entryAccount.baseEntries),
                bonusEntries: Number((entryAccount.bonusEntries as unknown as { toNumber: () => number }).toNumber?.() ?? entryAccount.bonusEntries),
              });
            }
          } catch {
            if (!cancelled) setUserEntry(null);
          }
        }
      } catch (e) {
        if (!cancelled) {
          console.error("Fetch error:", e);
          setError(e instanceof Error ? e.message : "Failed to fetch data");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    fetchAll();

    const interval = setInterval(fetchAll, 15000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [program, connection, wallet.publicKey, tick]);

  return { config, lottery, userEntry, vaultBalance, userTokenBalance, loading, error, program, refresh };
}
