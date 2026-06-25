import { useState, useEffect } from "react";
import { useWallet, useConnection } from "@solana/wallet-adapter-react";
import { SystemProgram } from "@solana/web3.js";
import { AnchorProvider, Program } from "@coral-xyz/anchor";
import { useLottery } from "../hooks/useLottery";
import { useToast } from "../contexts/ToastContext";
import {
  PROGRAM_ID, CONFIG_PDA, MINT_PDA, VAULT_PDA,
  TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID,
  getLotteryPda, formatTokenUnits,
} from "../constants";
import idl from "../lotto_token.json";

function useCountdown(targetTime: number | null) {
  const [remaining, setRemaining] = useState("");
  useEffect(() => {
    if (!targetTime || targetTime <= 0) { setRemaining("N/A"); return; }
    const tick = () => {
      const diff = (targetTime * 1000) - Date.now();
      if (diff <= 0) { setRemaining("Available now!"); return; }
      const d = Math.floor(diff / 86400000);
      const h = Math.floor((diff % 86400000) / 3600000);
      const m = Math.floor((diff % 3600000) / 60000);
      const s = Math.floor((diff % 60000) / 1000);
      setRemaining(`${d}d ${h}h ${m}m ${s}s`);
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [targetTime]);
  return remaining;
}

export function Lottery() {
  const { publicKey } = useWallet();
  const { connection } = useConnection();
  const { config, lottery, userEntry, loading, refresh } = useLottery();
  const toast = useToast();
  const [claimLoading, setClaimLoading] = useState(false);

  const countdown = useCountdown(
    lottery && !lottery.resolved && lottery.startTime
      ? lottery.startTime + (config?.resolveDelay ?? 604800)
      : null
  );

  async function handleClaim() {
    if (!publicKey || !lottery || lottery.prizeClaimed) return;
    setClaimLoading(true);
    try {
      const { getAssociatedTokenAddressSync } = await import("@solana/spl-token");
      const provider = new AnchorProvider(connection, window.solana as never, { commitment: "confirmed" });
      const program = new Program(idl as never, provider) as any;

      const lotteryPda = getLotteryPda(lottery.round);
      const winnerAta = getAssociatedTokenAddressSync(MINT_PDA, publicKey, false, TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID);
      const vaultAta = getAssociatedTokenAddressSync(MINT_PDA, VAULT_PDA, false, TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID);

      const sig = await (program.methods as any)
        .claimPrize()
        .accounts({
          winner: publicKey,
          winnerTokenAccount: winnerAta,
          vault: VAULT_PDA,
          vaultTokenAccount: vaultAta,
          mint: MINT_PDA,
          lottery: lotteryPda,
          config: CONFIG_PDA,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .rpc();

      toast.showToast(`✅ Prize claimed! ${formatTokenUnits(lottery.prizeAmount)} tokens received!`, "success");
      refresh();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      toast.showToast(`❌ ${msg}`, "error");
    } finally {
      setClaimLoading(false);
    }
  }

  if (loading && !lottery) {
    return <div style={{ display: "flex", justifyContent: "center", padding: 80 }}><div className="spinner" /></div>;
  }

  return (
    <div>
      <HeaderSection
        title="Weekly Lottery"
        subtitle="80% to winner · 10% keeper · 10% rollover"
        emoji="🎲"
      />
      {lottery ? (
        <>
          <RoundStats lottery={lottery} config={config} userEntry={userEntry} countdown={countdown} />
          <RoundStatusCard lottery={lottery} />
          {lottery.resolved && !lottery.prizeClaimed && (
            <button
              className="btn btn-gold" style={{ width: "100%", padding: 16, fontSize: "1rem" }}
              onClick={handleClaim} disabled={claimLoading}
            >
              {claimLoading ? "⏳ Claiming..." : "🏆 Claim Your Prize"}
            </button>
          )}
          {lottery.prizeClaimed && (
            <div className="card" style={{ textAlign: "center", borderColor: "rgba(16, 185, 129, 0.3)" }}>
              <div style={{ fontSize: 32, marginBottom: 8 }}>✅</div>
              <p style={{ color: "var(--accent-green)", fontWeight: 600 }}>Prize has been claimed for this round!</p>
            </div>
          )}
        </>
      ) : (
        <EmptyState message="No active round. Check back when the keeper starts one!" />
      )}
    </div>
  );
}

function HeaderSection({ title, subtitle, emoji }: { title: string; subtitle: string; emoji: string }) {
  return (
    <div style={{ textAlign: "center", marginBottom: 32 }}>
      <div style={{ fontSize: 48, marginBottom: 8 }}>{emoji}</div>
      <h1 className="card-header" style={{ fontSize: "1.5rem", marginBottom: 8, textAlign: "center" }}>{title}</h1>
      <p style={{ color: "var(--text-muted)", fontSize: "0.875rem" }}>{subtitle}</p>
    </div>
  );
}

function RoundStats({ lottery, config, userEntry, countdown }: any) {
  return (
    <div className="stat-grid" style={{ marginBottom: 24 }}>
      <StatCard label="Round" value={`#${lottery.round}`} color="violet" />
      <StatCard label="Prize Pool" value={formatTokenUnits(lottery.prizeAmount)} subtitle="tokens" color="gold" />
      <StatCard
        label="Countdown"
        value={lottery.resolved ? "✅ Resolved" : countdown}
        color={lottery.resolved ? "green" : "gold"}
      />
      <StatCard
        label="Your Entries"
        value={(userEntry ? userEntry.baseEntries + userEntry.bonusEntries : 0).toLocaleString()}
        subtitle={userEntry?.bonusEntries > 0 ? `+${userEntry.bonusEntries} bonus` : undefined}
        color="violet"
      />
    </div>
  );
}

function StatCard({ label, value, subtitle, color }: { label: string; value: string; subtitle?: string; color: string }) {
  return (
    <div className="stat-card">
      <div className="stat-label">{label}</div>
      <div className={`stat-value ${color}`}>{value}</div>
      {subtitle && <div style={{ fontSize: "0.7rem", color: "var(--text-muted)", marginTop: 4 }}>{subtitle}</div>}
    </div>
  );
}

function StatusRow({ label, done }: { label: string; done: boolean }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
      <span style={{ color: "var(--text-muted)", fontSize: "0.9rem" }}>{label}</span>
      <span style={{
        fontSize: "0.8rem", fontWeight: 600, padding: "4px 12px", borderRadius: 6,
        background: done ? "rgba(16, 185, 129, 0.1)" : "rgba(239, 68, 68, 0.1)",
        color: done ? "var(--accent-green)" : "var(--accent-red)",
      }}>
        {done ? "✅ Done" : "⏳ Pending"}
      </span>
    </div>
  );
}

function RoundStatusCard({ lottery }: any) {
  return (
    <div className="card" style={{ marginBottom: 24 }}>
      <div className="card-header">Round #{lottery.round} Status</div>
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <StatusRow label="Snapshot" done={lottery.snapshotSubmitted} />
        <StatusRow label="Resolved" done={lottery.resolved} />
        <StatusRow label="Prize Claimed" done={lottery.prizeClaimed} />
        {lottery.resolved && (
          <div style={{ marginTop: 8, padding: 12, background: "rgba(245, 158, 11, 0.08)", borderRadius: 8 }}>
            <div style={{ fontSize: "0.8rem", color: "var(--text-muted)", marginBottom: 4 }}>Winner</div>
            <div style={{ fontWeight: 600, color: "var(--accent-gold)", wordBreak: "break-all" }}>
              🏆 {lottery.winner.toBase58()}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function EmptyState({ message }: { message: string }) {
  return (
    <div className="card" style={{ textAlign: "center", padding: 40 }}>
      <div style={{ fontSize: 48, marginBottom: 12 }}>📭</div>
      <p style={{ color: "var(--text-muted)", fontSize: "0.875rem" }}>{message}</p>
    </div>
  );
}
