import { Routes, Route, Navigate } from "react-router-dom";
import { useWallet } from "@solana/wallet-adapter-react";
import { Header } from "./components/Header";
import { Home } from "./pages/Home";
import { BuyTokens } from "./pages/BuyTokens";
import { Lottery } from "./pages/Lottery";
import { Referral } from "./pages/Referral";

function App() {
  const { connected } = useWallet();

  return (
    <div style={{ minHeight: "100vh", background: "#08000f" }}>
      <Header />
      <div className="page">
        {!connected ? (
          <div className="hero-section">
            <div style={{ fontSize: 64, marginBottom: 16 }}>🎲</div>
            <h1 className="hero-title">LottoToken</h1>
            <p className="hero-subtitle">
              A Solana Token-2022 with a weekly weighted lottery — connect your wallet to get started
            </p>
            <div style={{
              display: "inline-flex",
              gap: 12,
              padding: "12px 24px",
              background: "rgba(124, 58, 237, 0.1)",
              border: "1px solid rgba(124, 58, 237, 0.2)",
              borderRadius: 12,
              color: "#a78bfa",
              fontSize: "0.875rem",
              marginTop: 8,
            }}>
              🔌 Connect your wallet above to participate
            </div>
          </div>
        ) : (
          <>
            <nav className="nav-tabs">
              <NavLink to="/" label="🏠 Dashboard" />
              <NavLink to="/buy" label="🪙 Buy Tokens" />
              <NavLink to="/lottery" label="🎲 Lottery" />
              <NavLink to="/referral" label="🤝 Referral" />
            </nav>
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/buy" element={<BuyTokens />} />
              <Route path="/lottery" element={<Lottery />} />
              <Route path="/referral" element={<Referral />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </>
        )}
      </div>
    </div>
  );
}

function NavLink({ to, label }: { to: string; label: string }) {
  const isActive = location.pathname === to;
  return (
    <a
      href={to}
      className={`nav-tab${isActive ? " active" : ""}`}
      onClick={(e) => {
        e.preventDefault();
        window.history.pushState({}, "", to);
        window.dispatchEvent(new PopStateEvent("popstate"));
      }}
    >
      {label}
    </a>
  );
}

export default App;
