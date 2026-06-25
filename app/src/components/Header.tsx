import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { useWallet } from "@solana/wallet-adapter-react";
import { truncatePubkey } from "../constants";

export function Header() {
  const { publicKey } = useWallet();

  return (
    <header style={{
      borderBottom: "1px solid rgba(124, 58, 237, 0.2)",
      background: "rgba(8, 0, 15, 0.8)",
      backdropFilter: "blur(12px)",
      position: "sticky",
      top: 0,
      zIndex: 100,
    }}>
      <div style={{
        maxWidth: 1100,
        margin: "0 auto",
        padding: "0 24px",
        height: 64,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ fontSize: 28 }}>🎲</span>
          <div>
            <div style={{
              fontWeight: 800,
              fontSize: "1.125rem",
              background: "linear-gradient(135deg, #a78bfa, #f59e0b)",
              WebkitBackgroundClip: "text",
              WebkitTextFillColor: "transparent",
              backgroundClip: "text",
            }}>
              LottoToken
            </div>
            <div style={{ fontSize: "0.65rem", color: "#6b7280", marginTop: -2 }}>
              Devnet · Token-2022
            </div>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          {publicKey && (
            <div style={{
              fontSize: "0.75rem",
              color: "#6b7280",
              background: "rgba(124, 58, 237, 0.08)",
              border: "1px solid rgba(124, 58, 237, 0.2)",
              borderRadius: 8,
              padding: "6px 12px",
            }}>
              {truncatePubkey(publicKey.toString())}
            </div>
          )}
          <WalletMultiButton />
        </div>
      </div>
    </header>
  );
}
