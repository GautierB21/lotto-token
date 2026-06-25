import * as anchor from "@coral-xyz/anchor";
import { Program, web3, BN } from "@coral-xyz/anchor";
import { LottoToken } from "../target/types/lotto_token";
import { assert } from "chai";
import {
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";

const TOKEN_2022_PROGRAM_ID = new web3.PublicKey("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");

describe("lotto-token", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace.LottoToken as Program<LottoToken>;

  // Derive PDAs
  const [configPda] = web3.PublicKey.findProgramAddressSync(
    [Buffer.from("config")],
    program.programId
  );
  const [mintAuthorityPda] = web3.PublicKey.findProgramAddressSync(
    [Buffer.from("mint_authority")],
    program.programId
  );
  const [mintPda] = web3.PublicKey.findProgramAddressSync(
    [Buffer.from("mint")],
    program.programId
  );
  const [vaultPda] = web3.PublicKey.findProgramAddressSync(
    [Buffer.from("vault")],
    program.programId
  );

  it("Initialize", async () => {
    const tx = await (program.methods as any)
      .initialize(new BN(150), new BN(172800), new BN(5))
      .accounts({
        authority: provider.wallet.publicKey,
        config: configPda,
        mintAuthority: mintAuthorityPda,
        mint: mintPda,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        systemProgram: web3.SystemProgram.programId,
      })
      .rpc();

    console.log("Initialize tx:", tx);

    const config: any = await program.account.config.fetch(configPda);
    assert.equal(config.authority.toString(), provider.wallet.publicKey.toString());
    assert.equal(config.feeBps, 150);
    assert.equal(config.timelockSeconds.toNumber(), 172800);
    assert.equal(config.resolveDelay.toNumber(), 5);
    assert.equal(config.paused, false);
  });

  it("Init vault", async () => {
    const tx = await (program.methods as any)
      .initVault()
      .accounts({
        authority: provider.wallet.publicKey,
        config: configPda,
        mintAuthority: mintAuthorityPda,
        mint: mintPda,
        vault: vaultPda,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        systemProgram: web3.SystemProgram.programId,
      })
      .rpc();

    console.log("Init vault tx:", tx);
  });

  it("Mint initial supply", async () => {
    const authorityAta = getAssociatedTokenAddressSync(
      mintPda,
      provider.wallet.publicKey,
      false,
      TOKEN_2022_PROGRAM_ID
    );

    // Create ATA first
    const { createAssociatedTokenAccountInstruction } = require("@solana/spl-token");
    const createAtaIx = createAssociatedTokenAccountInstruction(
      provider.wallet.publicKey,
      authorityAta,
      provider.wallet.publicKey,
      mintPda,
      TOKEN_2022_PROGRAM_ID
    );

    const tx0 = await provider.sendAndConfirm(
      new web3.Transaction().add(createAtaIx)
    );
    console.log("Create ATA tx:", tx0);

    const supply = new BN("1000000000000000000");

    const tx = await (program.methods as any)
      .mintInitialSupply(supply)
      .accounts({
        authority: provider.wallet.publicKey,
        config: configPda,
        mintAuthority: mintAuthorityPda,
        mint: mintPda,
        destination: authorityAta,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
      })
      .rpc();

    console.log("Mint tx:", tx);

    const balance = await provider.connection.getTokenAccountBalance(authorityAta);
    assert.equal(balance.value.amount, supply.toString());
  });

  let user1: web3.Keypair;
  let user1Ata: web3.PublicKey;
  let user2: web3.Keypair;
  let user2Ata: web3.PublicKey;

  it("Buy tokens (user1)", async () => {
    user1 = web3.Keypair.generate();
    const sig = await provider.connection.requestAirdrop(
      user1.publicKey,
      10 * web3.LAMPORTS_PER_SOL
    );
    await provider.connection.confirmTransaction(sig);

    user1Ata = getAssociatedTokenAddressSync(
      mintPda, user1.publicKey, false, TOKEN_2022_PROGRAM_ID
    );

    const buyAmount = new BN("9000"); // 9000 uTokens = 0.000009 tokens (price: amount * 1,000,000 lamports)

    const [userEntryPda] = web3.PublicKey.findProgramAddressSync(
      [Buffer.from("user_entry"), new BN(0).toArrayLike(Buffer, "le", 8), user1.publicKey.toBuffer()],
      program.programId
    );

    const tx = await (program.methods as any)
      .buyTokens(buyAmount)
      .accounts({
        buyer: user1.publicKey,
        config: configPda,
        mintAuthority: mintAuthorityPda,
        mint: mintPda,
        buyerTokenAccount: user1Ata,
        userEntry: userEntryPda,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: anchor.utils.token.ASSOCIATED_PROGRAM_ID,
        systemProgram: web3.SystemProgram.programId,
      })
      .signers([user1])
      .rpc();

    console.log("User1 buy tx:", tx);

    const balance = await provider.connection.getTokenAccountBalance(user1Ata);
    assert.equal(balance.value.amount, buyAmount.toString());
  });

  it("Buy tokens (user2)", async () => {
    user2 = web3.Keypair.generate();
    const sig = await provider.connection.requestAirdrop(
      user2.publicKey,
      10 * web3.LAMPORTS_PER_SOL
    );
    await provider.connection.confirmTransaction(sig);

    user2Ata = getAssociatedTokenAddressSync(
      mintPda, user2.publicKey, false, TOKEN_2022_PROGRAM_ID
    );

    const buyAmount = new BN("9000"); // 9000 uTokens

    const [userEntryPda] = web3.PublicKey.findProgramAddressSync(
      [Buffer.from("user_entry"), new BN(0).toArrayLike(Buffer, "le", 8), user2.publicKey.toBuffer()],
      program.programId
    );

    const tx = await (program.methods as any)
      .buyTokens(buyAmount)
      .accounts({
        buyer: user2.publicKey,
        config: configPda,
        mintAuthority: mintAuthorityPda,
        mint: mintPda,
        buyerTokenAccount: user2Ata,
        userEntry: userEntryPda,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: anchor.utils.token.ASSOCIATED_PROGRAM_ID,
        systemProgram: web3.SystemProgram.programId,
      })
      .signers([user2])
      .rpc();

    console.log("User2 buy tx:", tx);

    const balance = await provider.connection.getTokenAccountBalance(user2Ata);
    assert.equal(balance.value.amount, buyAmount.toString());
  });

  it("Set resolve delay (propose)", async () => {
    const tx = await (program.methods as any)
      .setResolveDelay(new BN(3600))
      .accounts({
        authority: provider.wallet.publicKey,
        config: configPda,
      })
      .rpc();

    console.log("Set resolve delay tx:", tx);

    const config: any = await program.account.config.fetch(configPda);
    assert.isNotNull(config.pendingResolveDelay);
    assert.equal(config.pendingResolveDelay.toNumber(), 3600);
  });

  let lotteryPda: web3.PublicKey;

  it("Start lottery round", async () => {
    lotteryPda = web3.PublicKey.findProgramAddressSync(
      [Buffer.from("lottery"), new BN(0).toArrayLike(Buffer, "le", 8)],
      program.programId
    )[0];

    const tx = await (program.methods as any)
      .startRound()
      .accounts({
        caller: provider.wallet.publicKey,
        config: configPda,
        lottery: lotteryPda,
        systemProgram: web3.SystemProgram.programId,
      })
      .rpc();

    console.log("Start round tx:", tx);

    const config: any = await program.account.config.fetch(configPda);
    assert.equal(config.currentRound.toNumber(), 0);

    const lottery: any = await program.account.lotteryState.fetch(lotteryPda);
    assert.equal(lottery.round.toNumber(), 1);
    assert.equal(lottery.snapshotSubmitted, false);
  });

  it("Submit snapshot", async () => {
    const merkleRoot = Buffer.alloc(32, 0);

    const tx = await (program.methods as any)
      .submitSnapshot(Array.from(merkleRoot))
      .accounts({
        authority: provider.wallet.publicKey,
        config: configPda,
        lottery: lotteryPda,
      })
      .rpc();

    console.log("Snapshot tx:", tx);

    const lottery: any = await program.account.lotteryState.fetch(lotteryPda);
    assert.equal(lottery.snapshotSubmitted, true);
  });

  it("Resolve round", async () => {
    // Wait for the 5-second delay required by the contract
    await new Promise(r => setTimeout(r, 6000));

    const slotHashes = new web3.PublicKey("SysvarS1otHashes111111111111111111111111111");

    const tx = await (program.methods as any)
      .resolveRound()
      .accounts({
        caller: provider.wallet.publicKey,
        config: configPda,
        lottery: lotteryPda,
        slotHashes: slotHashes,
      })
      .rpc();

    console.log("Resolve tx:", tx);

    const lottery: any = await program.account.lotteryState.fetch(lotteryPda);
    assert.equal(lottery.resolved, true);
  });

  it("Claim prize", async () => {
    const winner = provider.wallet;

    const winnerAta = getAssociatedTokenAddressSync(
      mintPda, winner.publicKey, false, TOKEN_2022_PROGRAM_ID
    );

    const keeper = web3.Keypair.generate();
    const keeperSig = await provider.connection.requestAirdrop(
      keeper.publicKey, 1 * web3.LAMPORTS_PER_SOL
    );
    await provider.connection.confirmTransaction(keeperSig);

    const keeperAta = getAssociatedTokenAddressSync(
      mintPda, keeper.publicKey, false, TOKEN_2022_PROGRAM_ID
    );

    // Create keeper ATA
    const { createAssociatedTokenAccountInstruction } = require("@solana/spl-token");
    const createKeeperAtaIx = createAssociatedTokenAccountInstruction(
      provider.wallet.publicKey,
      keeperAta,
      keeper.publicKey,
      mintPda,
      TOKEN_2022_PROGRAM_ID
    );
    await provider.sendAndConfirm(new web3.Transaction().add(createKeeperAtaIx));

    const tx = await (program.methods as any)
      .claimPrize([])
      .accounts({
        winner: winner.publicKey,
        config: configPda,
        lottery: lotteryPda,
        mintAuthority: mintAuthorityPda,
        mint: mintPda,
        vault: vaultPda,
        winnerTokenAccount: winnerAta,
        keeperTokenAccount: keeperAta,
        userTokenAccount: winnerAta,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
      })
      .rpc();

    console.log("Claim tx:", tx);

    const lottery: any = await program.account.lotteryState.fetch(lotteryPda);
    assert.equal(lottery.prizeClaimed, true);
    assert.equal(lottery.winner.toString(), winner.publicKey.toString());
  });
});
