import { PublicKey } from "@solana/web3.js";
import BN from "bn.js";

export const PROGRAM_ID = new PublicKey("9WArpJ9XgBVDP3NdKdjQC4EjSXAqAXFWWM2hjVq6RWDf");
export const TOKEN_2022_PROGRAM_ID = new PublicKey("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
export const ASSOCIATED_TOKEN_PROGRAM_ID = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");

export const DEVNET_RPC = "https://api.devnet.solana.com";

export const TOKEN_DECIMALS = 9;
export const LAMPORTS_PER_SOL = 1_000_000_000;
// price: 1 raw token unit = 1_000_000 lamports = 0.001 SOL
export const LAMPORTS_PER_UNIT = 1_000_000;

export const [CONFIG_PDA] = PublicKey.findProgramAddressSync(
  [Buffer.from("config")],
  PROGRAM_ID
);

export const [MINT_AUTHORITY_PDA] = PublicKey.findProgramAddressSync(
  [Buffer.from("mint_authority")],
  PROGRAM_ID
);

export const [MINT_PDA] = PublicKey.findProgramAddressSync(
  [Buffer.from("mint")],
  PROGRAM_ID
);

export const [VAULT_PDA] = PublicKey.findProgramAddressSync(
  [Buffer.from("vault")],
  PROGRAM_ID
);

export function getLotteryPda(round: number | BN): PublicKey {
  const roundBN = typeof round === "number" ? new BN(round) : round;
  const roundBuffer = roundBN.toArrayLike(Buffer, "le", 8);
  const [pda] = PublicKey.findProgramAddressSync(
    [Buffer.from("lottery"), roundBuffer],
    PROGRAM_ID
  );
  return pda;
}

export function getUserEntryPda(round: number | BN, user: PublicKey): PublicKey {
  const roundBN = typeof round === "number" ? new BN(round) : round;
  const roundBuffer = roundBN.toArrayLike(Buffer, "le", 8);
  const [pda] = PublicKey.findProgramAddressSync(
    [Buffer.from("user_entry"), roundBuffer, user.toBuffer()],
    PROGRAM_ID
  );
  return pda;
}

export function getReferralPda(referrer: PublicKey, buyer: PublicKey): PublicKey {
  const [pda] = PublicKey.findProgramAddressSync(
    [Buffer.from("referral"), referrer.toBuffer(), buyer.toBuffer()],
    PROGRAM_ID
  );
  return pda;
}

export function formatSol(lamports: number | BN): string {
  const l = typeof lamports === "number" ? lamports : lamports.toNumber();
  return (l / LAMPORTS_PER_SOL).toFixed(4);
}

export function formatTokenUnits(units: number | BN): string {
  const u = typeof units === "number" ? units : units.toNumber();
  return u.toLocaleString();
}

export function truncatePubkey(pk: string): string {
  return `${pk.slice(0, 4)}…${pk.slice(-4)}`;
}
