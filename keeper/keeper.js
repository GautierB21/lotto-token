/**
 * Lotto Token Keeper
 *
 * Watches the on-chain state every CHECK_INTERVAL_MINUTES and drives the
 * weekly lottery draw through its full lifecycle:
 *   start_round → submit_snapshot → resolve_round → claim_prize
 *
 * The keeper wallet must be the program authority (set during `initialize`)
 * because `submit_snapshot` requires `has_one = authority`.
 *
 * MVP note: current_round is never incremented on-chain, so only one full
 * round cycle is possible without a contract upgrade that bumps current_round.
 */

import { Connection, Keypair, PublicKey, SYSVAR_SLOT_HASHES_PUBKEY } from "@solana/web3.js";
import * as anchor from "@coral-xyz/anchor";
import {
  TOKEN_2022_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, resolve } from "path";
import dotenv from "dotenv";

dotenv.config();

const __dirname = dirname(fileURLToPath(import.meta.url));

// ── Configuration ─────────────────────────────────────────────────────────────

const RPC_URL = process.env.RPC_URL || "http://localhost:8899";
const KEYPAIR_PATH = (process.env.KEYPAIR_PATH || "~/.config/solana/id.json")
  .replace(/^~/, process.env.HOME || "");
const CHECK_INTERVAL_MINUTES = parseInt(process.env.CHECK_INTERVAL_MINUTES || "60", 10);
const PROGRAM_ID = new PublicKey(
  process.env.PROGRAM_ID || "9WArpJ9XgBVDP3NdKdjQC4EjSXAqAXFWWM2hjVq6RWDf"
);

// ── Logging ───────────────────────────────────────────────────────────────────

function log(msg) {
  process.stdout.write(`[${new Date().toISOString()}] ${msg}\n`);
}

function logErr(ctx, err) {
  const code = err?.error?.errorCode?.code ?? err?.code ?? "";
  const msg = err?.error?.errorMessage ?? err?.message ?? String(err);
  log(`ERROR [${ctx}]${code ? ` (${code})` : ""}: ${msg}`);
}

// ── Anchor error matching ─────────────────────────────────────────────────────

function isError(err, name) {
  return (
    err?.error?.errorCode?.code === name ||
    String(err).includes(name)
  );
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function bnToNumber(bn) {
  return Number(bn.toString());
}

function sleep(ms) {
  return new Promise((res) => setTimeout(res, ms));
}

function roundBuf(n) {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64LE(BigInt(n));
  return buf;
}

// ── Bootstrap ─────────────────────────────────────────────────────────────────

async function main() {
  log("═══════════════════════════════════════════════");
  log("  Lotto Token Keeper starting");
  log(`  RPC:      ${RPC_URL}`);
  log(`  Program:  ${PROGRAM_ID.toBase58()}`);
  log(`  Interval: ${CHECK_INTERVAL_MINUTES} min`);
  log("═══════════════════════════════════════════════");

  let keypair;
  try {
    keypair = Keypair.fromSecretKey(
      new Uint8Array(JSON.parse(readFileSync(KEYPAIR_PATH, "utf-8")))
    );
    log(`Wallet: ${keypair.publicKey.toBase58()}`);
  } catch (err) {
    console.error(`Cannot load keypair from "${KEYPAIR_PATH}": ${err.message}`);
    process.exit(1);
  }

  const idl = JSON.parse(
    readFileSync(resolve(__dirname, "../target/idl/lotto_token.json"), "utf-8")
  );

  const connection = new Connection(RPC_URL, "confirmed");
  const wallet = new anchor.Wallet(keypair);
  const provider = new anchor.AnchorProvider(connection, wallet, {
    commitment: "confirmed",
    skipPreflight: false,
  });
  const program = new anchor.Program(idl, provider);

  // Static PDAs
  const [configPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("config")],
    PROGRAM_ID
  );
  const [mintPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("mint")],
    PROGRAM_ID
  );
  const [mintAuthorityPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("mint_authority")],
    PROGRAM_ID
  );
  const [vaultPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("vault")],
    PROGRAM_ID
  );
  const keeperAta = getAssociatedTokenAddressSync(
    mintPda,
    keypair.publicKey,
    false,
    TOKEN_2022_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );

  log(`Config PDA:  ${configPda.toBase58()}`);
  log(`Mint PDA:    ${mintPda.toBase58()}`);
  log(`Vault PDA:   ${vaultPda.toBase58()}`);
  log(`Keeper ATA:  ${keeperAta.toBase58()}`);

  const ctx = {
    program,
    connection,
    keypair,
    configPda,
    mintPda,
    mintAuthorityPda,
    vaultPda,
    keeperAta,
  };

  // First tick immediately, then on interval
  await tick(ctx);
  while (true) {
    log(`Sleeping ${CHECK_INTERVAL_MINUTES} min until next check…`);
    await sleep(CHECK_INTERVAL_MINUTES * 60 * 1000);
    await tick(ctx);
  }
}

// ── Tick ──────────────────────────────────────────────────────────────────────

async function tick(ctx) {
  const {
    program,
    connection,
    keypair,
    configPda,
    mintPda,
    mintAuthorityPda,
    vaultPda,
    keeperAta,
  } = ctx;

  log("─── tick ───");

  // 1. Fetch config (abort gracefully if validator is offline)
  let config;
  try {
    config = await program.account.config.fetch(configPda);
  } catch (_) {
    log("Config account unavailable – validator offline or program not deployed. Will retry next interval.");
    return;
  }

  if (config.paused) {
    log("Program is PAUSED. Skipping until an operator calls emergency_pause(false).");
    return;
  }

  const now = Math.floor(Date.now() / 1000);
  const currentRound = bnToNumber(config.currentRound);
  const lastRoundEnd = bnToNumber(config.lastRoundEnd);
  const resolveDelay = bnToNumber(config.resolveDelay);

  log(`config → current_round: ${currentRound}  last_round_end: ${lastRoundEnd}  resolve_delay: ${resolveDelay}s`);

  // 2. Derive lottery PDA for the current round slot
  const [lotteryPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("lottery"), roundBuf(currentRound)],
    program.programId
  );

  // 3. Fetch lottery account (may not exist yet)
  let lottery = null;
  try {
    lottery = await program.account.lotteryState.fetch(lotteryPda);
  } catch (_) {
    // Account does not exist → no active round
  }

  // ── A: No active round → start_round ────────────────────────────────────
  if (!lottery) {
    const nextAvailable = lastRoundEnd + 7 * 86400;
    if (now < nextAvailable) {
      const secsLeft = nextAvailable - now;
      log(
        `Round not ready. Opens in ${(secsLeft / 3600).toFixed(2)}h` +
          ` (${new Date(nextAvailable * 1000).toISOString()}).`
      );
      return;
    }

    log("Calling start_round…");
    try {
      const tx = await program.methods
        .startRound()
        .accounts({
          caller: keypair.publicKey,
          config: configPda,
          lottery: lotteryPda,
          systemProgram: anchor.web3.SystemProgram.programId,
        })
        .rpc();
      log(`start_round OK  tx: ${tx}`);
    } catch (err) {
      if (isError(err, "RoundNotReady")) {
        log("start_round: on-chain clock says not ready yet.");
      } else {
        logErr("start_round", err);
      }
    }
    return;
  }

  const round = bnToNumber(lottery.round);
  const startTime = bnToNumber(lottery.startTime);
  log(
    `lottery round ${round} → snapshot: ${lottery.snapshotSubmitted}  ` +
      `resolved: ${lottery.resolved}  claimed: ${lottery.prizeClaimed}`
  );

  // ── D: Round fully complete ──────────────────────────────────────────────
  if (lottery.prizeClaimed) {
    log(
      `Round ${round} COMPLETE.  winner: ${lottery.winner.toBase58()}  ` +
        `prize: ${lottery.prizeAmount.toString()} tokens`
    );
    log(
      "MVP note: current_round is not auto-incremented on-chain. " +
        "A contract authority must bump it (or upgrade the program) before a new round can start."
    );
    return;
  }

  // ── B: Submit snapshot ───────────────────────────────────────────────────
  if (!lottery.snapshotSubmitted) {
    // Production: enumerate all lotto token holders, build a weighted Merkle
    // tree, and submit the root. For MVP we use a zero root; winner selection
    // in resolve_round is driven by slot-hash entropy, not the Merkle root.
    const merkleRoot = Array(32).fill(0);
    log("Calling submit_snapshot (zero Merkle root, MVP)…");
    try {
      const tx = await program.methods
        .submitSnapshot(merkleRoot)
        .accounts({
          authority: keypair.publicKey,
          config: configPda,
          lottery: lotteryPda,
        })
        .rpc();
      log(`submit_snapshot OK  tx: ${tx}`);
    } catch (err) {
      if (isError(err, "SnapshotAlreadySubmitted")) {
        log("submit_snapshot: already submitted (another keeper beat us).");
      } else {
        logErr("submit_snapshot", err);
      }
    }
    return;
  }

  // ── C: Resolve round ─────────────────────────────────────────────────────
  if (!lottery.resolved) {
    const resolveAt = startTime + resolveDelay;
    if (now < resolveAt) {
      const secsLeft = resolveAt - now;
      log(
        `resolve_round not ready. Eligible in ${(secsLeft / 3600).toFixed(2)}h` +
          ` (${new Date(resolveAt * 1000).toISOString()}).`
      );
      return;
    }

    log("Calling resolve_round…");
    try {
      const tx = await program.methods
        .resolveRound()
        .accounts({
          caller: keypair.publicKey,
          config: configPda,
          lottery: lotteryPda,
          slotHashes: SYSVAR_SLOT_HASHES_PUBKEY,
        })
        .rpc();
      log(`resolve_round OK  tx: ${tx}`);
    } catch (err) {
      if (isError(err, "AlreadyResolved")) {
        log("resolve_round: already resolved (another keeper beat us).");
      } else if (isError(err, "TooEarly")) {
        log("resolve_round: on-chain clock says too early. Will retry.");
      } else if (isError(err, "SnapshotNotSubmitted")) {
        log("resolve_round: snapshot not submitted yet (unexpected). Will retry.");
      } else {
        logErr("resolve_round", err);
      }
    }
    return;
  }

  // ── D (partial): Claim prize ─────────────────────────────────────────────
  log("Round resolved. Checking vault balance…");

  let vaultBalance = 0n;
  try {
    const info = await connection.getTokenAccountBalance(vaultPda);
    vaultBalance = BigInt(info.value.amount);
    log(`Vault balance: ${vaultBalance} tokens`);
  } catch (err) {
    log(`Cannot read vault balance (vault may not exist yet): ${err.message}`);
    return;
  }

  if (vaultBalance === 0n) {
    log("Vault is empty – nothing to claim. Waiting for fees to accumulate.");
    return;
  }

  // The MVP claim_prize check requires the caller to hold tokens (NoTokens guard).
  let keeperBalance = 0n;
  try {
    const info = await connection.getTokenAccountBalance(keeperAta);
    keeperBalance = BigInt(info.value.amount);
    log(`Keeper token balance: ${keeperBalance}`);
  } catch (_) {
    log(
      "WARNING: Keeper has no token account or zero balance. " +
        "Call buy_tokens first so the keeper wallet can pass the NoTokens eligibility check."
    );
    return;
  }

  if (keeperBalance === 0n) {
    log(
      "WARNING: Keeper token balance is 0. " +
        "Cannot call claim_prize (NoTokens). Buy tokens with the keeper wallet first."
    );
    return;
  }

  log("Calling claim_prize…");
  try {
    const tx = await program.methods
      .claimPrize([]) // empty Merkle proof (MVP – real proof not required)
      .accounts({
        winner: keypair.publicKey,
        config: configPda,
        lottery: lotteryPda,
        mintAuthority: mintAuthorityPda,
        mint: mintPda,
        vault: vaultPda,
        winnerTokenAccount: keeperAta,
        keeperTokenAccount: keeperAta, // keeper earns the 10% reward
        userTokenAccount: keeperAta,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
      })
      .rpc();
    log(`claim_prize OK  tx: ${tx}`);
  } catch (err) {
    if (isError(err, "AlreadyClaimed")) {
      log("claim_prize: already claimed (another keeper beat us).");
    } else if (isError(err, "NoTokens")) {
      log("claim_prize: NoTokens – keeper must hold tokens to be eligible.");
    } else if (isError(err, "NotResolved")) {
      log("claim_prize: not resolved yet (unexpected). Will retry.");
    } else {
      logErr("claim_prize", err);
    }
  }
}

// ── Entry point ───────────────────────────────────────────────────────────────

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
