import { useLottery } from "../hooks/useLottery";
import { useWallet } from "@solana/wallet-adapter-react";
import { formatSol, formatTokenUnits, MINT_PDA, VAULT_PDA, LAMPORTS_PER_SOL } from "../constants";

export function Home() {
  const { publicKey } = useWallet();
  const { config, lottery, vaultBalance, userTokenBalance, loading, error } = useLottery();

  if (loading && !config) {
    return (
      <div style={{ display: "flex", justifyContent: "center", padding: 80 }}>
        <div className="spinner" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="card" style={{ textAlign: "center", color: "var(--accent-red)", padding: 40 }}>
        ⚠️ {error}
      </div>
    );
  }

  return (
    <div>
      <div className="hero-section" style={{ paddingTop: 20, paddingBottom: 24 }}>
        <h1 className="hero-title" style={{ fontSize: "2rem" }}>🎲 Dashboard</h1>
        <p className="hero-subtitle" style={{ fontSize: "0.9rem" }}>
          Weekly lottery powered by Solana Token-2022
        </p>
      </div>

      <div className="stat-grid" style={{ marginBottom: 24 }}>
        <div className="stat-card">
          <div className="stat-label">Token Mint</div>
          <div className="stat-value violet" style={{ fontSize: "0.8rem", wordBreak: "break-all" }}>
            {MINT_PDA.toBase58().slice(0, 16)}…
          </div>
        </div>
        {config && (
          <>
            <div className="stat-card">
              <div className="stat-label">Your Balance</div>
              <div className="stat-value gold">{formatTokenUnits(userTokenBalance)}</div>
              <div style={{ fontSize: "0.7rem", color: "var(--text-muted)", marginTop: 4 }}>
                tokens
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Vault (Fees)</div>
              <div className="stat-value green">{formatTokenUnits(vaultBalance)}</div>
              <div style={{ fontSize: "0.7rem", color: "var(--text-muted)", marginTop: 4 }}>
                tokens collected
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Current Round</div>
              <div className="stat-value violet">{lottery?.round ?? config.currentRound}</div>
              <div style={{ fontSize: "0.7rem", color: "var(--text-muted)", marginTop: 4 }}>
                {lottery?.resolved ? "✅ Resolved" : lottery?.snapshotSubmitted ? "📸 Snapshot taken" : lottery ? "⏳ Active" : "⏸️ Not started"}
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Transfer Fee</div>
              <div className="stat-value" style={{ color: "#a78bfa" }}>{(config.feeBps / 100).toFixed(1)}%</div>
              <div style={{ fontSize: "0.7rem", color: "var(--text-muted)", marginTop: 4 }}>
                per transfer
              </div>
            </div>
          </>
        )}
      </div>

      {!config && !loading && (
        <div className="card" style={{ textAlign: "center", padding: 40 }}>
          <div style={{ fontSize: 48, marginBottom: 12 }}>🚀</div>
          <h2 style={{ marginBottom: 8 }}>Program Not Initialized</h2>
          <p style={{ color: "var(--text-muted)", fontSize: "0.875rem" }}>
            The program hasn't been initialized on this cluster. Run the Initialize instruction first.
          </p>
        </div>
      )}

      {lottery && lottery.resolved && !lottery.prizeClaimed && (
        <div className="card" style={{
          marginTop: 24,
          borderColor: "rgba(245, 158, 11, 0.4)",
          textAlign: "center",
          padding: 32,
        }}>
          <div style={{ fontSize: 48, marginBottom: 8 }}>🏆</div>
          <h2 style={{ marginBottom: 8, color: "var(--accent-gold)" }}>Round Resolved!</h2>
          <p style={{ color: "var(--text-muted)", fontSize: "0.875rem" }}>
            Winner: {lottery.winner.toBase58().slice(0, 16)}…
          </p>
          <p style={{ color: "var(--accent-gold)", fontWeight: 700, fontSize: "1.25rem", marginTop: 8 }}>
            Prize: {formatTokenUnits(lottery.prizeAmount)} tokens
          </p>
          {lottery.winner.equals(publicKey!) && (
            <div style={{ marginTop: 16 }}>
              🎉 You won! Go to the Lottery page to claim your prize.
            </div>
          )}
        </div>
      )}

      <div className="stat-grid" style={{ marginTop: 24 }}>
        <div className="card" style={{ textAlign: "center" }}>
          <div style={{ fontSize: 32, marginBottom: 8 }}>🪙</div>
          <h3 style={{ fontSize: "0.9rem", marginBottom: 8 }}>Buy Tokens</h3>
          <p style={{ fontSize: "0.8rem", color: "var(--text-muted)", marginBottom: 12 }}>
            Get lottery entries with every token
          </p>
          <a href="/buy" className="btn btn-primary" onClick={(e) => { e.preventDefault(); window.history.pushState({}, "", "/buy"); window.dispatchEvent(new PopStateEvent("popstate")); }}>
            Buy Now →
          </a>
        </div>
        <div className="card" style={{ textAlign: "center" }}>
          <div style={{ fontSize: 32, marginBottom: 8 }}>🎲</div>
          <h3 style={{ fontSize: "0.9rem", marginBottom: 8 }}>Lottery</h3>
          <p style={{ fontSize: "0.8rem", color: "var(--text-muted)", marginBottom: 12 }}>
            Track rounds and claim prizes
          </p>
          <a href="/lottery" className="btn btn-primary" onClick={(e) => { e.preventDefault(); window.history.pushState({}, "", "/lottery"); window.dispatchEvent(new PopStateEvent("popstate")); }}>
            View Lottery →
          </a>
        </div>
        <div className="card" style={{ textAlign: "center" }}>
          <div style={{ fontSize: 32, marginBottom: 8 }}>🤝</div>
          <h3 style={{ fontSize: "0.9rem", marginBottom: 8 }}>Referral</h3>
          <p style={{ fontSize: "0.8rem", color: "var(--text-muted)", marginBottom: 12 }}>
            Earn bonus entries by referring friends
          </p>
          <a href="/referral" className="btn btn-primary" onClick={(e) => { e.preventDefault(); window.history.pushState({}, "", "/referral"); window.dispatchEvent(new PopStateEvent("popstate")); }}>
            Refer Friends →
          </a>
        </div>
      </div>
    </div>
  );
}
