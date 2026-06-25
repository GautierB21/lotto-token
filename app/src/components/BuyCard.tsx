import { useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { SystemProgram } from "@solana/web3.js";
import BN from "bn.js";
import type { LotteryData } from "../hooks/useLottery";
import { useToast } from "../contexts/ToastContext";
import {
  CONFIG_PDA,
  MINT_AUTHORITY_PDA,
  MINT_PDA,
  TOKEN_2022_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  LAMPORTS_PER_UNIT,
  LAMPORTS_PER_SOL,
  getUserEntryPda,
} from "../constants";

interface Props {
  data: LotteryData;
}

export function BuyCard({ data }: Props) {
  const { program, config, refresh } = data;
  const { publicKey } = useWallet();
  const { showToast } = useToast();

  const [amount, setAmount] = useState("");
  const [referrer, setReferrer] = useState("");
  const [loading, setLoading] = useState(false);

  const parsedAmount = parseInt(amount) || 0;
  const solCost = (parsedAmount * LAMPORTS_PER_UNIT) / LAMPORTS_PER_SOL;

  async function handleBuy() {
    if (!program || !publicKey || parsedAmount <= 0) return;
    setLoading(true);
    try {
      const currentRound = config?.currentRound ?? 0;
      const userEntryPda = getUserEntryPda(currentRound, publicKey);

      const tx = await (program.methods as never as {
        buyTokens: (amount: BN) => {
          accounts: (a: Record<string, unknown>) => {
            rpc: () => Promise<string>
          }
        }
      }).buyTokens(new BN(parsedAmount))
        .accounts({
          buyer: publicKey,
          config: CONFIG_PDA,
          mintAuthority: MINT_AUTHORITY_PDA,
          mint: MINT_PDA,
          buyerTokenAccount: getBuyerAta(publicKey),
          userEntry: userEntryPda,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .rpc();

      showToast(`Bought ${parsedAmount.toLocaleString()} units! Tx: ${tx.slice(0, 8)}…`, "success");

      // Register referral if provided
      if (referrer.trim()) {
        try {
          const { PublicKey } = await import("@solana/web3.js");
          const { getReferralPda } = await import("../constants");
          const referrerPk = new PublicKey(referrer.trim());
          const referralPda = getReferralPda(referrerPk, publicKey);

          await (program.methods as never as {
            registerReferral: (buyer: unknown, amount: BN) => {
              accounts: (a: Record<string, unknown>) => {
                rpc: () => Promise<string>
              }
            }
          }).registerReferral(publicKey, new BN(parsedAmount))
            .accounts({
              referrer: referrerPk,
              config: CONFIG_PDA,
              referralRecord: referralPda,
              buyer: publicKey,
              systemProgram: SystemProgram.programId,
            })
            .rpc();

          showToast("Referral registered!", "success");
        } catch {
          showToast("Buy succeeded but referral registration failed", "info");
        }
      }

      setAmount("");
      refresh();
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Transaction failed", "error");
    } finally {
      setLoading(false);
    }
  }

  function getBuyerAta(buyer: import("@solana/web3.js").PublicKey) {
    const { getAssociatedTokenAddressSync } = require("@solana/spl-token");
    return getAssociatedTokenAddressSync(MINT_PDA, buyer, false, TOKEN_2022_PROGRAM_ID);
  }

  const isDisabled = !publicKey || !program || parsedAmount <= 0 || loading || config?.paused;

  return (
    <div className="glass-card" style={{ padding: 24 }}>
      <div style={{ marginBottom: 20 }}>
        <div style={{ fontSize: "1.125rem", fontWeight: 700, color: "#e5e7eb", marginBottom: 4 }}>
          🎟 Buy Lottery Tickets
        </div>
        <div style={{ fontSize: "0.8rem", color: "#6b7280" }}>
          1 unit = 1 entry · costs 0.001 SOL each (MVP pricing)
        </div>
      </div>

      {config?.paused && (
        <div style={{
          background: "rgba(239, 68, 68, 0.08)",
          border: "1px solid rgba(239, 68, 68, 0.3)",
          borderRadius: 10,
          padding: "10px 14px",
          marginBottom: 16,
          color: "#f87171",
          fontSize: "0.875rem",
        }}>
          ⚠️ Program is paused
        </div>
      )}

      <div style={{ marginBottom: 14 }}>
        <label style={{ display: "block", fontSize: "0.75rem", color: "#9ca3af", marginBottom: 6, fontWeight: 500 }}>
          Amount (raw units)
        </label>
        <input
          className="input-field"
          type="number"
          min="1"
          step="1"
          placeholder="e.g. 1000"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </div>

      {parsedAmount > 0 && (
        <div style={{
          background: "rgba(124, 58, 237, 0.06)",
          border: "1px solid rgba(124, 58, 237, 0.15)",
          borderRadius: 10,
          padding: "10px 14px",
          marginBottom: 14,
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}>
          <span style={{ fontSize: "0.8rem", color: "#9ca3af" }}>Estimated cost</span>
          <span style={{ fontWeight: 700, color: "#a78bfa", fontSize: "1rem" }}>
            {solCost.toFixed(6)} SOL
          </span>
        </div>
      )}

      <div style={{ marginBottom: 18 }}>
        <label style={{ display: "block", fontSize: "0.75rem", color: "#9ca3af", marginBottom: 6, fontWeight: 500 }}>
          Referral code (optional)
        </label>
        <input
          className="input-field"
          type="text"
          placeholder="Referrer wallet address"
          value={referrer}
          onChange={(e) => setReferrer(e.target.value)}
        />
        <div style={{ fontSize: "0.7rem", color: "#4b5563", marginTop: 4 }}>
          Grants 10% bonus entries to your referrer
        </div>
      </div>

      <button className="btn-gold" onClick={handleBuy} disabled={isDisabled}>
        {loading ? "Processing…" : !publicKey ? "Connect Wallet" : `Buy ${parsedAmount > 0 ? `${parsedAmount.toLocaleString()} units` : "Tickets"}`}
      </button>

      <div style={{ marginTop: 12, fontSize: "0.7rem", color: "#4b5563" }}>
        Transfer fee (1.5%) is deducted on each transfer and accumulates in the prize vault.
      </div>
    </div>
  );
}
