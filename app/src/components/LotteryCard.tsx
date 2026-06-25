import { useState, useEffect } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { useConnection } from "@solana/wallet-adapter-react";
import type { ConfigState, LotteryState } from "../hooks/useLottery";
import { useToast } from "../contexts/ToastContext";
import { LAMPORTS_PER_SOL, formatSol, truncatePubkey } from "../constants";

interface Props {
  config: ConfigState | null;
  lottery: LotteryState | null;
  vaultBalance: number;
  program: ReturnType<typeof import("../hooks/useLottery").useLottery>["program"];
  refresh: () => void;
}

type RoundPhase =
  | "no_round"
  | "active"
  | "awaiting_snapshot"
  | "snapshot_submitted"
  | "ready_to_resolve"
  | "resolved"
  | "claimed";

function getRoundPhase(config: ConfigState | null, lottery: LotteryState | null): RoundPhase {
  if (!lottery) return "no_round";
  if (lottery.prizeClaimed) return "claimed";
  if (lottery.resolved) return "resolved";
  if (lottery.snapshotSubmitted) return "snapshot_submitted";
  const now = Math.floor(Date.now() / 1000);
  if (lottery.startTime > 0 && now >= lottery.startTime + 7 * 86400) return "awaiting_snapshot";
  return "active";
}

function Countdown({ targetTimestamp }: { targetTimestamp: number }) {
  const [remaining, setRemaining] = useState(0);

  useEffect(() => {
    const update = () => {
      const now = Math.floor(Date.now() / 1000);
      setRemaining(Math.max(0, targetTimestamp - now));
    };
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [targetTimestamp]);

  const days = Math.floor(remaining / 86400);
  const hours = Math.floor((remaining % 86400) / 3600);
  const minutes = Math.floor((remaining % 3600) / 60);
  const seconds = remaining % 60;

  return (
    <div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap" }}>
      {[
        { value: days, label: "Days" },
        { value: hours, label: "Hours" },
        { value: minutes, label: "Min" },
        { value: seconds, label: "Sec" },
      ].map(({ value, label }) => (
        <div key={label} className="countdown-block">
          <div className="countdown-number">{String(value).padStart(2, "0")}</div>
          <div className="countdown-unit">{label}</div>
        </div>
      ))}
    </div>
  );
}

export function LotteryCard({ config, lottery, vaultBalance, program, refresh }: Props) {
  const { publicKey, signTransaction } = useWallet();
  const { connection } = useConnection();
  const { showToast } = useToast();
  const [loading, setLoading] = useState(false);

  const phase = getRoundPhase(config, lottery);
  const prizeEstimate = Math.floor(vaultBalance * 0.8);
  const nextRoundAt = config ? config.lastRoundEnd + 7 * 86400 : 0;
  const now = Math.floor(Date.now() / 1000);
  const canStartRound = config && now >= nextRoundAt;

  async function handleStartRound() {
    if (!program || !publicKey) return;
    setLoading(true);
    try {
      const { getLotteryPda, CONFIG_PDA } = await import("../constants");
      const { SystemProgram } = await import("@solana/web3.js");
      const currentRound = config!.currentRound;
      const lotteryPda = getLotteryPda(currentRound);

      const tx = await (program.methods as never as {
        startRound: () => { accounts: (a: Record<string, unknown>) => { rpc: () => Promise<string> } }
      }).startRound()
        .accounts({
          caller: publicKey,
          config: CONFIG_PDA,
          lottery: lotteryPda,
          systemProgram: SystemProgram.programId,
        })
        .rpc();

      showToast(`Round ${currentRound} started! Tx: ${tx.slice(0, 8)}…`, "success");
      refresh();
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Failed to start round", "error");
    } finally {
      setLoading(false);
    }
  }

  async function handleResolveRound() {
    if (!program || !publicKey) return;
    setLoading(true);
    try {
      const { getLotteryPda, CONFIG_PDA } = await import("../constants");
      const { PublicKey } = await import("@solana/web3.js");
      const currentRound = config!.currentRound;
      const lotteryPda = getLotteryPda(currentRound);
      const SLOT_HASHES_SYSVAR = new PublicKey("SysvarS1otHashes111111111111111111111111111");

      const tx = await (program.methods as never as {
        resolveRound: () => { accounts: (a: Record<string, unknown>) => { rpc: () => Promise<string> } }
      }).resolveRound()
        .accounts({
          caller: publicKey,
          config: CONFIG_PDA,
          lottery: lotteryPda,
          slotHashes: SLOT_HASHES_SYSVAR,
        })
        .rpc();

      showToast(`Round resolved! Tx: ${tx.slice(0, 8)}…`, "success");
      refresh();
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Failed to resolve round", "error");
    } finally {
      setLoading(false);
    }
  }

  const void_signTransaction = signTransaction; // suppress unused warning

  function PhaseLabel() {
    if (config?.paused) return <span className="badge-paused"><span className="pulse-dot" />Paused</span>;
    switch (phase) {
      case "no_round": return <span className="badge-pending"><span className="pulse-dot" />No Active Round</span>;
      case "active": return <span className="badge-active"><span className="pulse-dot" />Round Active</span>;
      case "awaiting_snapshot": return <span className="badge-pending"><span className="pulse-dot" />Awaiting Snapshot</span>;
      case "snapshot_submitted": return <span className="badge-pending"><span className="pulse-dot" />Snapshot Ready</span>;
      case "ready_to_resolve": return <span className="badge-pending"><span className="pulse-dot" />Ready to Resolve</span>;
      case "resolved": return <span className="badge-resolved">Round Resolved</span>;
      case "claimed": return <span className="badge-resolved">Prize Claimed</span>;
    }
  }

  return (
    <div className="glass-card glow-violet" style={{ padding: 24 }}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 20 }}>
        <div>
          <div style={{ fontSize: "0.75rem", color: "#6b7280", textTransform: "uppercase", letterSpacing: "0.05em", marginBottom: 4 }}>
            Current Round
          </div>
          <div style={{ fontSize: "2rem", fontWeight: 800, color: "#e5e7eb" }}>
            #{config?.currentRound ?? "—"}
          </div>
        </div>
        <PhaseLabel />
      </div>

      {/* Prize Pool */}
      <div style={{
        background: "rgba(245, 158, 11, 0.08)",
        border: "1px solid rgba(245, 158, 11, 0.2)",
        borderRadius: 12,
        padding: "16px 20px",
        marginBottom: 20,
        textAlign: "center",
      }}>
        <div style={{ fontSize: "0.7rem", color: "#d97706", textTransform: "uppercase", letterSpacing: "0.1em", marginBottom: 6 }}>
          🏆 Estimated Prize Pool (80% of vault)
        </div>
        <div style={{
          fontSize: "2.5rem",
          fontWeight: 800,
          background: "linear-gradient(135deg, #fbbf24, #d97706)",
          WebkitBackgroundClip: "text",
          WebkitTextFillColor: "transparent",
          backgroundClip: "text",
        }}>
          {prizeEstimate.toLocaleString()}
        </div>
        <div style={{ fontSize: "0.75rem", color: "#6b7280", marginTop: 2 }}>
          raw token units · vault: {vaultBalance.toLocaleString()} units
          ({formatSol(vaultBalance * 1_000_000)} SOL equiv.)
        </div>
      </div>

      {/* Stats row */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12, marginBottom: 20 }}>
        <div style={{ textAlign: "center", padding: "12px 8px", background: "rgba(124, 58, 237, 0.06)", borderRadius: 10, border: "1px solid rgba(124, 58, 237, 0.15)" }}>
          <div style={{ fontSize: "1.25rem", fontWeight: 700, color: "#a78bfa" }}>
            {config?.feeBps ? `${(config.feeBps / 100).toFixed(1)}%` : "—"}
          </div>
          <div style={{ fontSize: "0.65rem", color: "#6b7280", marginTop: 2, textTransform: "uppercase", letterSpacing: "0.05em" }}>Transfer Fee</div>
        </div>
        <div style={{ textAlign: "center", padding: "12px 8px", background: "rgba(124, 58, 237, 0.06)", borderRadius: 10, border: "1px solid rgba(124, 58, 237, 0.15)" }}>
          <div style={{ fontSize: "1.25rem", fontWeight: 700, color: "#a78bfa" }}>
            {lottery?.startTime
              ? new Date(lottery.startTime * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric" })
              : "—"}
          </div>
          <div style={{ fontSize: "0.65rem", color: "#6b7280", marginTop: 2, textTransform: "uppercase", letterSpacing: "0.05em" }}>Round Start</div>
        </div>
        <div style={{ textAlign: "center", padding: "12px 8px", background: "rgba(124, 58, 237, 0.06)", borderRadius: 10, border: "1px solid rgba(124, 58, 237, 0.15)" }}>
          <div style={{ fontSize: "1.25rem", fontWeight: 700, color: "#a78bfa" }}>80/10/10</div>
          <div style={{ fontSize: "0.65rem", color: "#6b7280", marginTop: 2, textTransform: "uppercase", letterSpacing: "0.05em" }}>Prize Split</div>
        </div>
      </div>

      {/* Countdown */}
      {phase === "active" && lottery?.startTime && (
        <div style={{ marginBottom: 20 }}>
          <div style={{ fontSize: "0.7rem", color: "#6b7280", textAlign: "center", marginBottom: 10, textTransform: "uppercase", letterSpacing: "0.05em" }}>
            Round ends in
          </div>
          <Countdown targetTimestamp={lottery.startTime + 7 * 86400} />
        </div>
      )}

      {/* Winner info */}
      {(phase === "resolved" || phase === "claimed") && lottery && (
        <div style={{
          background: "rgba(124, 58, 237, 0.08)",
          border: "1px solid rgba(124, 58, 237, 0.2)",
          borderRadius: 12,
          padding: "14px 18px",
          marginBottom: 20,
        }}>
          <div style={{ fontSize: "0.7rem", color: "#7c3aed", textTransform: "uppercase", marginBottom: 6 }}>
            {lottery.prizeClaimed ? "🎉 Winner" : "🎯 Selected Winner"}
          </div>
          <div style={{ fontFamily: "monospace", fontSize: "0.875rem", color: "#c4b5fd" }}>
            {lottery.winner.toString() === "11111111111111111111111111111111"
              ? "Pending..."
              : truncatePubkey(lottery.winner.toString())}
          </div>
          <div style={{ fontSize: "0.75rem", color: "#6b7280", marginTop: 4 }}>
            Prize: {lottery.prizeAmount.toLocaleString()} units
          </div>
        </div>
      )}

      {/* Action buttons */}
      {phase === "no_round" && (
        <div>
          {!canStartRound && config && (
            <div style={{ marginBottom: 16 }}>
              <div style={{ fontSize: "0.7rem", color: "#6b7280", textAlign: "center", marginBottom: 10, textTransform: "uppercase" }}>
                Next round available in
              </div>
              <Countdown targetTimestamp={nextRoundAt} />
            </div>
          )}
          <button
            className="btn-primary"
            onClick={handleStartRound}
            disabled={loading || !publicKey || !canStartRound}
          >
            {loading ? "Starting…" : canStartRound ? "🚀 Start New Round" : "⏳ Waiting for Round"}
          </button>
        </div>
      )}

      {phase === "snapshot_submitted" && (
        <button
          className="btn-outline"
          onClick={handleResolveRound}
          disabled={loading || !publicKey}
          style={{ width: "100%" }}
        >
          {loading ? "Resolving…" : "🎲 Resolve Round"}
        </button>
      )}

      {phase === "awaiting_snapshot" && (
        <div style={{
          textAlign: "center",
          padding: "12px",
          background: "rgba(245, 158, 11, 0.05)",
          borderRadius: 10,
          border: "1px dashed rgba(245, 158, 11, 0.3)",
          color: "#fbbf24",
          fontSize: "0.875rem",
        }}>
          ⏳ Waiting for keeper to submit snapshot…
        </div>
      )}

      <div style={{ marginTop: 12, fontSize: "0.7rem", color: "#4b5563", textAlign: "center" }}>
        Program: 9WArp…WDf · Token-2022 · 1.5% transfer fee → vault
      </div>
    </div>
  );
}
