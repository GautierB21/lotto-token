import { useState } from "react";
import { useWallet, useConnection } from "@solana/wallet-adapter-react";
import { SystemProgram, PublicKey } from "@solana/web3.js";
import { AnchorProvider, Program } from "@coral-xyz/anchor";
import { useToast } from "../contexts/ToastContext";
import { PROGRAM_ID, CONFIG_PDA, getReferralPda } from "../constants";
import idl from "../lotto_token.json";

export function Referral() {
  const { publicKey } = useWallet();
  const { connection } = useConnection();
  const toast = useToast();
  const [referralAddress, setReferralAddress] = useState("");
  const [loading, setLoading] = useState(false);

  const refLink = publicKey
    ? `${window.location.origin}/buy?ref=${publicKey.toBase58()}`
    : "Connect wallet to get your link";

  async function handleRegister() {
    if (!publicKey || !referralAddress) return;
    setLoading(true);
    try {
      const referrer = new PublicKey(referralAddress);
      const referralPda = getReferralPda(referrer, publicKey);

      if (referrer.equals(publicKey)) {
        toast.showToast("❌ Cannot refer yourself", "error");
        setLoading(false);
        return;
      }

      const provider = new AnchorProvider(connection, window.solana as never, { commitment: "confirmed" });
      const program = new Program(idl as never, provider) as any;

      await (program.methods as any)
        .registerReferral(referrer)
        .accounts({
          buyer: publicKey,
          referrer: referrer,
          referral: referralPda,
          config: CONFIG_PDA,
          systemProgram: SystemProgram.programId,
        })
        .rpc();

      toast.showToast("✅ Referral registered!", "success");
      setReferralAddress("");
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      toast.showToast(`❌ ${msg}`, "error");
    } finally {
      setLoading(false);
    }
  }

  function copyRefLink() {
    navigator.clipboard.writeText(refLink);
    toast.showToast("📋 Referral link copied!", "info");
  }

  return (
    <div>
      <div style={{ textAlign: "center", marginBottom: 32 }}>
        <div style={{ fontSize: 48, marginBottom: 8 }}>🤝</div>
        <h1 className="card-header" style={{ fontSize: "1.5rem", marginBottom: 8, textAlign: "center" }}>
          Referral Program
        </h1>
        <p style={{ color: "var(--text-muted)", fontSize: "0.875rem" }}>
          Earn bonus lottery entries by referring friends
        </p>
      </div>

      <div className="card" style={{ maxWidth: 600, margin: "0 auto 24px" }}>
        <div className="card-header">Your Referral Link</div>
        <div style={{
          background: "rgba(0, 0, 0, 0.3)", border: "1px solid var(--border)",
          borderRadius: 10, padding: "12px 16px", marginBottom: 12,
          fontSize: "0.8rem", wordBreak: "break-all", color: "var(--text-secondary)",
        }}>
          {refLink}
        </div>
        <button className="btn btn-primary" style={{ width: "100%" }} onClick={copyRefLink} disabled={!publicKey}>
          📋 Copy Referral Link
        </button>
      </div>

      {publicKey && (
        <div className="card" style={{ maxWidth: 600, margin: "0 auto" }}>
          <div className="card-header">How It Works</div>
          <Step num="1️⃣" title="Share your link" desc="Send your referral link to friends. They'll get bonus tokens when they buy through it." />
          <Step num="2️⃣" title="They buy tokens" desc="When someone uses your link, you get bonus lottery entries." />
          <Step num="3️⃣" title="More chances to win" desc="Bonus entries increase your odds in the weekly draw." />

          <div style={{ marginTop: 24, paddingTop: 20, borderTop: "1px solid var(--border)" }}>
            <div style={{ fontSize: "0.9rem", fontWeight: 600, marginBottom: 12, color: "var(--text-secondary)" }}>
              Register a Referrer
            </div>
            <p style={{ fontSize: "0.8rem", color: "var(--text-muted)", marginBottom: 12 }}>
              If someone referred you, enter their wallet address here before buying tokens:
            </p>
            <div style={{ display: "flex", gap: 8 }}>
              <input
                className="input" style={{ flex: 1 }}
                placeholder="Referrer wallet address"
                value={referralAddress} onChange={(e) => setReferralAddress(e.target.value)}
              />
              <button className="btn btn-gold" onClick={handleRegister} disabled={!referralAddress || loading}>
                {loading ? "..." : "Register"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Step({ num, title, desc }: { num: string; title: string; desc: string }) {
  return (
    <div style={{ display: "flex", gap: 12, alignItems: "flex-start", marginBottom: 16 }}>
      <span style={{ fontSize: 24 }}>{num}</span>
      <div>
        <strong>{title}</strong>
        <p style={{ color: "var(--text-muted)", fontSize: "0.8rem", marginTop: 4 }}>{desc}</p>
      </div>
    </div>
  );
}
