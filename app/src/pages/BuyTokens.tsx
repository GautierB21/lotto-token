import { useState } from "react";
import { useWallet, useConnection } from "@solana/wallet-adapter-react";
import { SystemProgram } from "@solana/web3.js";
import { BN, AnchorProvider, Program } from "@coral-xyz/anchor";
import { useLottery } from "../hooks/useLottery";
import { useToast } from "../contexts/ToastContext";
import {
  PROGRAM_ID, MINT_PDA, MINT_AUTHORITY_PDA, VAULT_PDA, CONFIG_PDA,
  TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID,
  LAMPORTS_PER_SOL, LAMPORTS_PER_UNIT, formatTokenUnits,
} from "../constants";
import idl from "../lotto_token.json";

export function BuyTokens() {
  const { publicKey } = useWallet();
  const { connection } = useConnection();
  const { userTokenBalance, refresh } = useLottery();
  const toast = useToast();
  const [solAmount, setSolAmount] = useState("");
  const [loading, setLoading] = useState(false);

  const tokenAmount = solAmount
    ? Math.floor((parseFloat(solAmount) * LAMPORTS_PER_SOL) / LAMPORTS_PER_UNIT)
    : 0;

  async function handleBuy() {
    if (!publicKey || !solAmount || tokenAmount <= 0) return;
    setLoading(true);
    try {
      const solLamports = Math.floor(parseFloat(solAmount) * LAMPORTS_PER_SOL);
      const provider = new AnchorProvider(connection, window.solana as never, { commitment: "confirmed" });
      const program = new Program(idl as never, provider) as any;

      const sig = await (program.methods as any)
        .buyTokens(new BN(solLamports))
        .accounts({
          user: publicKey,
          vault: VAULT_PDA,
          mint: MINT_PDA,
          mintAuthority: MINT_AUTHORITY_PDA,
          config: CONFIG_PDA,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .rpc();

      toast.showToast(`✅ Bought ${formatTokenUnits(tokenAmount)} tokens!`, "success");
      setSolAmount("");
      refresh();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      toast.showToast(`❌ ${msg}`, "error");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div>
      <div style={{ textAlign: "center", marginBottom: 32 }}>
        <div style={{ fontSize: 48, marginBottom: 8 }}>🪙</div>
        <h1 className="card-header" style={{ fontSize: "1.5rem", marginBottom: 8, textAlign: "center" }}>
          Buy LottoTokens
        </h1>
        <p style={{ color: "var(--text-muted)", fontSize: "0.875rem" }}>
          Every token = 1 lottery entry. 1 SOL = {Math.floor(LAMPORTS_PER_SOL / LAMPORTS_PER_UNIT).toLocaleString()} tokens
        </p>
      </div>

      <div className="card" style={{ maxWidth: 480, margin: "0 auto" }}>
        <div style={{ marginBottom: 20 }}>
          <label style={{ display: "block", fontSize: "0.8rem", color: "var(--text-muted)", marginBottom: 8 }}>
            Amount in SOL
          </label>
          <div style={{ display: "flex", gap: 8 }}>
            <input
              type="number" className="input" placeholder="0.1" min="0" step="0.01"
              value={solAmount} onChange={(e) => setSolAmount(e.target.value)}
            />
            <span style={{ display: "flex", alignItems: "center", padding: "0 16px", color: "var(--accent-gold)", fontWeight: 700 }}>
              SOL
            </span>
          </div>
        </div>

        {solAmount && tokenAmount > 0 && (
          <PreviewCard tokenAmount={tokenAmount} solAmount={solAmount} balance={userTokenBalance} />
        )}

        <button
          className="btn btn-primary" style={{ width: "100%" }}
          onClick={handleBuy}
          disabled={!publicKey || !solAmount || tokenAmount <= 0 || loading}
        >
          {loading ? "⏳ Buying..." : "🪙 Buy Tokens"}
        </button>
      </div>
    </div>
  );
}

function PreviewCard({ tokenAmount, solAmount, balance }: { tokenAmount: number; solAmount: string; balance: number }) {
  return (
    <div style={{ background: "rgba(124, 58, 237, 0.08)", borderRadius: 10, padding: 16, marginBottom: 20 }}>
      <Row label="You receive" value={`${tokenAmount.toLocaleString()} tokens`} color="var(--accent-gold)" />
      <Row label="Price" value={`${solAmount} SOL`} />
      <Row label="Your balance" value={`${balance.toLocaleString()} tokens`} />
    </div>
  );
}

function Row({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
      <span style={{ color: "var(--text-muted)", fontSize: "0.85rem" }}>{label}</span>
      <span style={{ fontWeight: 700, color: color ?? "var(--text-primary)" }}>{value}</span>
    </div>
  );
}
