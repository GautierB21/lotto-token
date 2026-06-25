use anchor_lang::prelude::*;
use anchor_spl::token_2022;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token_interface::{Mint, TokenAccount, Token2022};

declare_id!("9WArpJ9XgBVDP3NdKdjQC4EjSXAqAXFWWM2hjVq6RWDf");

#[program]
pub mod lotto_token {
    use super::*;

    /// Initialize the program: create config and Token-2022 mint with transfer fee
    pub fn initialize(ctx: Context<Initialize>, fee_bps: u16, timelock_seconds: u64, resolve_delay: u64) -> Result<()> {
        let config = &mut ctx.accounts.config;
        config.authority = ctx.accounts.authority.key();
        config.fee_bps = fee_bps;
        config.timelock_seconds = timelock_seconds;
        config.pending_fee_bps = None;
        config.pending_timelock_seconds = None;
        config.pending_timestamp = 0;
        config.paused = false;
        config.bump = ctx.bumps.config;
        config.mint_bump = ctx.bumps.mint_authority;
        config.last_round_end = 0;
        config.current_round = 0;
        config.resolve_delay = resolve_delay;
        config.pending_resolve_delay = None;
        config.pending_resolve_delay_timestamp = 0;

        // Pre-copy keys to avoid borrow conflicts during CPIs
        let token_program_key = ctx.accounts.token_program.key();
        let mint_authority_key = *ctx.accounts.mint_authority.key;
        let authority_key = *ctx.accounts.authority.key;
        let mint_key = *ctx.accounts.mint.key;

        // Calculate space: Mint base + TransferFeeConfig TLV + AccountType discriminator
        let mint_size = spl_token_2022::extension::ExtensionType::try_calculate_account_len::<spl_token_2022::state::Mint>(
            &[spl_token_2022::extension::ExtensionType::TransferFeeConfig],
        )?;

        // Step 1: Create mint account via system program (PDA-signed)
        let lamports = Rent::get()?.minimum_balance(mint_size);
        let mint_bump_val = ctx.bumps.mint;
        let mint_bump_bytes = [mint_bump_val];

        let create_acct_ix = anchor_lang::solana_program::system_instruction::create_account(
            &authority_key,
            &mint_key,
            lamports,
            mint_size as u64,
            &token_program_key,
        );
        anchor_lang::solana_program::program::invoke_signed(
            &create_acct_ix,
            &[
                ctx.accounts.authority.to_account_info(),
                ctx.accounts.mint.to_account_info(),
                ctx.accounts.system_program.to_account_info(),
            ],
            &[&[b"mint", &mint_bump_bytes]],
        )?;

        // Step 2: Initialize TransferFeeConfig extension BEFORE initializing mint
        let init_fee_ix = spl_token_2022::extension::transfer_fee::instruction::initialize_transfer_fee_config(
            &token_program_key,
            &mint_key,
            Some(&mint_authority_key),
            Some(&mint_authority_key),
            150,        // 1.5% = 150 bps
            u64::MAX,   // no cap on maximum fee
        )?;
        anchor_lang::solana_program::program::invoke(
            &init_fee_ix,
            &[ctx.accounts.mint.to_account_info()],
        )?;

        // Step 3: Initialize the mint (must come after extension init)
        let init_mint_ix = spl_token_2022::instruction::initialize_mint2(
            &token_program_key,
            &mint_key,
            &mint_authority_key,
            None,
            9,
        )?;
        anchor_lang::solana_program::program::invoke(
            &init_mint_ix,
            &[ctx.accounts.mint.to_account_info()],
        )?;

        Ok(())
    }

    /// Initialize the vault token account (separate from main init to reduce stack)
    pub fn init_vault(ctx: Context<InitVault>) -> Result<()> {
        let config = &mut ctx.accounts.config;
        config.vault_bump = ctx.bumps.vault;
        Ok(())
    }

    /// Mint initial supply to the authority
    pub fn mint_initial_supply(ctx: Context<MintInitialSupply>, amount: u64) -> Result<()> {
        let seeds = &[
            b"mint_authority".as_ref(),
            &[ctx.accounts.config.mint_bump],
        ];
        let signer_seeds = &[&seeds[..]];

        token_2022::mint_to(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                token_2022::MintTo {
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.destination.to_account_info(),
                    authority: ctx.accounts.mint_authority.to_account_info(),
                },
                signer_seeds,
            ),
            amount,
        )?;
        Ok(())
    }

    /// Harvest accumulated transfer fees from Token-2022
    pub fn harvest_fees(ctx: Context<HarvestFees>) -> Result<()> {
        // Use spl_token_2022 withdraw_withheld_tokens_from_mint instruction via CPI
        let withdraw_ix = spl_token_2022::extension::transfer_fee::instruction::withdraw_withheld_tokens_from_mint(
            &ctx.accounts.token_program.key(),
            &ctx.accounts.mint.key(),
            &ctx.accounts.vault.key(),
            &ctx.accounts.mint_authority.key(),
            &[],
        )?;

        let seeds = &[b"mint_authority".as_ref(), &[ctx.accounts.config.mint_bump]];
        let signer_seeds = &[&seeds[..]];

        anchor_lang::solana_program::program::invoke_signed(
            &withdraw_ix,
            &[
                ctx.accounts.token_program.to_account_info(),
                ctx.accounts.mint.to_account_info(),
                ctx.accounts.vault.to_account_info(),
                ctx.accounts.mint_authority.to_account_info(),
            ],
            signer_seeds,
        )?;

        Ok(())
    }
    /// Update config with timelock
    pub fn update_config(
        ctx: Context<UpdateConfig>,
        new_fee_bps: u16,
        new_timelock_seconds: u64,
    ) -> Result<()> {
        let config = &mut ctx.accounts.config;
        config.pending_fee_bps = Some(new_fee_bps);
        config.pending_timelock_seconds = Some(new_timelock_seconds);
        config.pending_timestamp = Clock::get()?.unix_timestamp as u64 + config.timelock_seconds;
        emit!(ConfigChangePending {
            fee_bps: new_fee_bps,
            timelock_seconds: new_timelock_seconds,
            effective_at: config.pending_timestamp,
        });
        Ok(())
    }

    /// Execute pending config change after timelock
    pub fn execute_config_change(ctx: Context<ExecuteConfigChange>) -> Result<()> {
        let config = &mut ctx.accounts.config;
        let now = Clock::get()?.unix_timestamp as u64;
        require!(
            now >= config.pending_timestamp,
            LottoError::TimelockNotExpired
        );
        require!(config.pending_fee_bps.is_some(), LottoError::NoPendingChange);

        config.fee_bps = config.pending_fee_bps.unwrap();
        config.timelock_seconds = config.pending_timelock_seconds.unwrap();
        config.pending_fee_bps = None;
        config.pending_timelock_seconds = None;
        config.pending_timestamp = 0;
        Ok(())
    }

    /// Propose a new resolve_delay (takes effect after 48h timelock)
    pub fn set_resolve_delay(ctx: Context<SetResolveDelay>, new_delay: u64) -> Result<()> {
        let config = &mut ctx.accounts.config;
        config.pending_resolve_delay = Some(new_delay);
        config.pending_resolve_delay_timestamp = Clock::get()?.unix_timestamp as u64 + 48 * 3600;
        emit!(ResolveDelayChangePending {
            new_delay,
            effective_at: config.pending_resolve_delay_timestamp,
        });
        Ok(())
    }

    /// Execute pending resolve_delay change after 48h timelock
    pub fn execute_resolve_delay_change(ctx: Context<ExecuteResolveDelayChange>) -> Result<()> {
        let config = &mut ctx.accounts.config;
        let now = Clock::get()?.unix_timestamp as u64;
        require!(
            now >= config.pending_resolve_delay_timestamp,
            LottoError::TimelockNotExpired
        );
        require!(config.pending_resolve_delay.is_some(), LottoError::NoPendingChange);
        config.resolve_delay = config.pending_resolve_delay.unwrap();
        config.pending_resolve_delay = None;
        config.pending_resolve_delay_timestamp = 0;
        Ok(())
    }

    /// Emergency pause/unpause
    pub fn emergency_pause(ctx: Context<EmergencyPause>, paused: bool) -> Result<()> {
        let config = &mut ctx.accounts.config;
        config.paused = paused;
        Ok(())
    }

    /// Start a new lottery round (permissionless, 7 days after last round)
    pub fn start_round(ctx: Context<StartRound>) -> Result<()> {
        let config = &mut ctx.accounts.config;
        let lottery = &mut ctx.accounts.lottery;
        let now = Clock::get()?.unix_timestamp as u64;

        require!(!config.paused, LottoError::Paused);
        require!(
            now >= config.last_round_end + 7 * 86400,
            LottoError::RoundNotReady
        );

        config.last_round_end = now;

        lottery.round = config.current_round.checked_add(1).unwrap();
        lottery.start_time = now;
        lottery.snapshot_submitted = false;
        lottery.resolved = false;
        lottery.winner = Pubkey::default();
        lottery.prize_amount = 0;
        Ok(())
    }

    /// Submit Merkle root of holder weights for current round
    pub fn submit_snapshot(ctx: Context<SubmitSnapshot>, merkle_root: [u8; 32]) -> Result<()> {
        let lottery = &mut ctx.accounts.lottery;
        require!(!lottery.snapshot_submitted, LottoError::SnapshotAlreadySubmitted);
        lottery.merkle_root = merkle_root;
        lottery.snapshot_submitted = true;
        Ok(())
    }

    /// Resolve round using slot hash for randomness (MVP approach)
    pub fn resolve_round(ctx: Context<ResolveRound>) -> Result<()> {
        let config = &mut ctx.accounts.config;
        let lottery = &mut ctx.accounts.lottery;
        let now = Clock::get()?.unix_timestamp as u64;

        require!(!config.paused, LottoError::Paused);
        require!(lottery.snapshot_submitted, LottoError::SnapshotNotSubmitted);
        require!(!lottery.resolved, LottoError::AlreadyResolved);
        require!(
            now >= lottery.start_time + config.resolve_delay,
            LottoError::TooEarly
        );

        // Get randomness from slot hash
        let slot_hashes = &ctx.accounts.slot_hashes;
        let slot_hash_account = slot_hashes.to_account_info();
        let data = slot_hash_account.data.borrow();
        // Use the most recent slot hash as entropy source
        let random_bytes = anchor_lang::solana_program::hash::hash(&data).to_bytes();

        lottery.resolved = true;
        lottery.randomness = random_bytes;

        emit!(RoundResolved {
            round: lottery.round,
            randomness: random_bytes,
        });
        Ok(())
    }

    /// Claim prize as winner (submit Merkle proof of eligibility)
    pub fn claim_prize(ctx: Context<ClaimPrize>, _merkle_proof: Vec<[u8; 32]>) -> Result<()> {
        let lottery = &mut ctx.accounts.lottery;
        require!(lottery.resolved, LottoError::NotResolved);
        require!(!lottery.prize_claimed, LottoError::AlreadyClaimed);

        // For MVP: simple check that caller has tokens (full Merkle verification in production)
        let caller_balance = ctx.accounts.user_token_account.amount;
        require!(caller_balance > 0, LottoError::NoTokens);

        // For MVP: first caller with tokens to claim gets the prize
        // (Production would use proper Merkle proof verification)
        let vault_balance = ctx.accounts.vault.amount;
        let prize = vault_balance * 80 / 100; // 80% to winner
        let keeper_reward = vault_balance * 10 / 100; // 10% to caller

        let mint_bump = ctx.accounts.config.mint_bump;
        let seeds = &[
            b"mint_authority".as_ref(),
            &[mint_bump],
        ];
        let signer_seeds = &[&seeds[..]];

        // Transfer prize to winner
        token_2022::transfer_checked(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                token_2022::TransferChecked {
                    from: ctx.accounts.vault.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.winner_token_account.to_account_info(),
                    authority: ctx.accounts.mint_authority.to_account_info(),
                },
                signer_seeds,
            ),
            prize,
            ctx.accounts.mint.decimals,
        )?;

        // Transfer keeper reward
        token_2022::transfer_checked(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                token_2022::TransferChecked {
                    from: ctx.accounts.vault.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.keeper_token_account.to_account_info(),
                    authority: ctx.accounts.mint_authority.to_account_info(),
                },
                signer_seeds,
            ),
            keeper_reward,
            ctx.accounts.mint.decimals,
        )?;

        lottery.prize_claimed = true;
        lottery.winner = ctx.accounts.winner.key();
        lottery.prize_amount = prize;

        emit!(PrizeClaimed {
            round: lottery.round,
            winner: ctx.accounts.winner.key(),
            amount: prize,
        });
        Ok(())
    }

    /// Buy tokens (without referral handling)
    pub fn buy_tokens(ctx: Context<BuyTokens>, amount: u64) -> Result<()> {
        require!(!ctx.accounts.config.paused, LottoError::Paused);

        // Clone key before mutable borrow
        let config_key = ctx.accounts.config.key();
        let mint_bump = ctx.accounts.config.mint_bump;
        let config_info = ctx.accounts.config.to_account_info();

        // Transfer SOL from buyer
        let lamports = amount * 1_000_000; // 1 token = 0.000001 SOL for MVP
        let ix = anchor_lang::solana_program::system_instruction::transfer(
            &ctx.accounts.buyer.key(),
            &config_key,
            lamports,
        );
        anchor_lang::solana_program::program::invoke(
            &ix,
            &[
                ctx.accounts.buyer.to_account_info(),
                config_info,
                ctx.accounts.system_program.to_account_info(),
            ],
        )?;

        // Mint tokens to buyer
        let seeds = &[
            b"mint_authority".as_ref(),
            &[mint_bump],
        ];
        let signer_seeds = &[&seeds[..]];

        token_2022::mint_to(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                token_2022::MintTo {
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.buyer_token_account.to_account_info(),
                    authority: ctx.accounts.mint_authority.to_account_info(),
                },
                signer_seeds,
            ),
            amount,
        )?;

        // Update user_entry base entries
        let user_entry = &mut ctx.accounts.user_entry;
        user_entry.user = ctx.accounts.buyer.key();
        user_entry.base_entries = user_entry.base_entries.checked_add(amount).unwrap();

        Ok(())
    }

    /// Register a referral after buying tokens
    pub fn register_referral(ctx: Context<RegisterReferral>, buyer: Pubkey, amount: u64) -> Result<()> {
        require!(!ctx.accounts.config.paused, LottoError::Paused);
        require!(ctx.accounts.referrer.key() != buyer, LottoError::SelfReferral);

        let referral_record = &mut ctx.accounts.referral_record;
        referral_record.referrer = ctx.accounts.referrer.key();
        referral_record.buyer = buyer;
        referral_record.total_purchased = referral_record
            .total_purchased
            .checked_add(amount)
            .unwrap();

        Ok(())
    }

    /// Claim referral bonus entries
    pub fn claim_referral_bonus(ctx: Context<ClaimReferralBonus>) -> Result<()> {
        let referral = &ctx.accounts.referral_record;
        let lottery = &ctx.accounts.lottery;
        require!(!referral.claimed, LottoError::AlreadyClaimed);

        let bonus_entries = referral.total_purchased / 10; // 10% bonus
        let user_entry = &mut ctx.accounts.user_entry;
        user_entry.user = ctx.accounts.referrer.key();
        user_entry.round = lottery.round;
        user_entry.base_entries = user_entry.base_entries.checked_add(bonus_entries).unwrap();

        // Mark as claimed
        let referral_mut = &mut ctx.accounts.referral_record;
        referral_mut.claimed = true;

        Ok(())
    }
}

// ---- Accounts ----

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub authority: Pubkey,
    pub fee_bps: u16,           // e.g. 150 = 1.5%
    pub timelock_seconds: u64,  // 48h = 172800
    pub pending_fee_bps: Option<u16>,
    pub pending_timelock_seconds: Option<u64>,
    pub pending_timestamp: u64,
    pub paused: bool,
    pub bump: u8,
    pub vault_bump: u8,
    pub mint_bump: u8,
    pub last_round_end: u64,
    pub current_round: u64,
    pub resolve_delay: u64,
    pub pending_resolve_delay: Option<u64>,
    pub pending_resolve_delay_timestamp: u64,
}

#[account]
#[derive(InitSpace)]
pub struct LotteryState {
    pub round: u64,
    pub start_time: u64,
    pub snapshot_submitted: bool,
    pub merkle_root: [u8; 32],
    pub resolved: bool,
    pub randomness: [u8; 32],
    pub prize_claimed: bool,
    pub winner: Pubkey,
    pub prize_amount: u64,
}

#[account]
#[derive(InitSpace)]
pub struct ReferralRecord {
    pub referrer: Pubkey,
    pub buyer: Pubkey,
    pub total_purchased: u64,
    pub claimed: bool,
}

#[account]
#[derive(InitSpace)]
pub struct UserEntry {
    pub user: Pubkey,
    pub round: u64,
    pub base_entries: u64,
    pub bonus_entries: u64,
}

// ---- Contexts ----

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,

    #[account(
        init,
        payer = authority,
        space = 8 + Config::INIT_SPACE,
        seeds = [b"config"],
        bump
    )]
    pub config: Box<Account<'info, Config>>,

    /// CHECK: PDA for mint authority
    #[account(
        seeds = [b"mint_authority"],
        bump
    )]
    pub mint_authority: AccountInfo<'info>,

    /// CHECK: Mint PDA - created and initialized manually to support TransferFee extension
    #[account(
        mut,
        seeds = [b"mint"],
        bump,
    )]
    pub mint: AccountInfo<'info>,

    pub token_program: Program<'info, Token2022>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct InitVault<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,

    #[account(
        mut,
        seeds = [b"config"],
        bump = config.bump,
        has_one = authority,
    )]
    pub config: Box<Account<'info, Config>>,

    /// CHECK: PDA for mint authority
    #[account(
        seeds = [b"mint_authority"],
        bump = config.mint_bump,
    )]
    pub mint_authority: AccountInfo<'info>,

    #[account(
        mut,
        seeds = [b"mint"],
        bump,
    )]
    pub mint: Box<InterfaceAccount<'info, Mint>>,

    #[account(
        init,
        seeds = [b"vault"],
        bump,
        payer = authority,
        token::mint = mint,
        token::authority = mint_authority,
        token::token_program = token_program,
    )]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,

    pub token_program: Program<'info, Token2022>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct MintInitialSupply<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,

    #[account(
        mut,
        seeds = [b"config"],
        bump = config.bump,
        has_one = authority,
    )]
    pub config: Box<Account<'info, Config>>,

    /// CHECK: PDA mint authority
    #[account(
        mut,
        seeds = [b"mint_authority"],
        bump = config.mint_bump,
    )]
    pub mint_authority: AccountInfo<'info>,

    #[account(
        mut,
        seeds = [b"mint"],
        bump,
    )]
    pub mint: Box<InterfaceAccount<'info, Mint>>,

    #[account(
        mut,
        token::mint = mint,
        token::authority = authority,
    )]
    pub destination: Box<InterfaceAccount<'info, TokenAccount>>,

    pub token_program: Program<'info, Token2022>,
}

#[derive(Accounts)]
pub struct HarvestFees<'info> {
    pub config: Box<Account<'info, Config>>,

    /// CHECK: PDA mint authority
    #[account(
        mut,
        seeds = [b"mint_authority"],
        bump = config.mint_bump,
    )]
    pub mint_authority: AccountInfo<'info>,

    #[account(
        mut,
        seeds = [b"mint"],
        bump,
    )]
    pub mint: Box<InterfaceAccount<'info, Mint>>,

    #[account(
        mut,
        seeds = [b"vault"],
        bump = config.vault_bump,
    )]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,

    pub token_program: Program<'info, Token2022>,
}

#[derive(Accounts)]
pub struct UpdateConfig<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,

    #[account(
        mut,
        seeds = [b"config"],
        bump = config.bump,
        has_one = authority,
    )]
    pub config: Box<Account<'info, Config>>,
}

#[derive(Accounts)]
pub struct ExecuteConfigChange<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,

    #[account(
        mut,
        seeds = [b"config"],
        bump = config.bump,
        has_one = authority,
    )]
    pub config: Box<Account<'info, Config>>,
}

#[derive(Accounts)]
pub struct SetResolveDelay<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,

    #[account(
        mut,
        seeds = [b"config"],
        bump = config.bump,
        has_one = authority,
    )]
    pub config: Box<Account<'info, Config>>,
}

#[derive(Accounts)]
pub struct ExecuteResolveDelayChange<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,

    #[account(
        mut,
        seeds = [b"config"],
        bump = config.bump,
        has_one = authority,
    )]
    pub config: Box<Account<'info, Config>>,
}

#[derive(Accounts)]
pub struct EmergencyPause<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,

    #[account(
        mut,
        seeds = [b"config"],
        bump = config.bump,
        has_one = authority,
    )]
    pub config: Box<Account<'info, Config>>,
}

#[derive(Accounts)]
pub struct StartRound<'info> {
    #[account(mut)]
    pub caller: Signer<'info>,

    #[account(
        mut,
        seeds = [b"config"],
        bump = config.bump,
    )]
    pub config: Box<Account<'info, Config>>,

    #[account(
        init,
        payer = caller,
        space = 8 + LotteryState::INIT_SPACE,
        seeds = [b"lottery", config.current_round.to_le_bytes().as_ref()],
        bump
    )]
    pub lottery: Box<Account<'info, LotteryState>>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SubmitSnapshot<'info> {
    pub authority: Signer<'info>,

    #[account(
        seeds = [b"config"],
        bump = config.bump,
        has_one = authority,
    )]
    pub config: Box<Account<'info, Config>>,

    #[account(
        mut,
        seeds = [b"lottery", config.current_round.to_le_bytes().as_ref()],
        bump,
    )]
    pub lottery: Box<Account<'info, LotteryState>>,
}

#[derive(Accounts)]
pub struct ResolveRound<'info> {
    pub caller: Signer<'info>,

    #[account(
        mut,
        seeds = [b"config"],
        bump = config.bump,
    )]
    pub config: Box<Account<'info, Config>>,

    #[account(
        mut,
        seeds = [b"lottery", config.current_round.to_le_bytes().as_ref()],
        bump,
    )]
    pub lottery: Box<Account<'info, LotteryState>>,

    /// CHECK: Slot hashes sysvar
    #[account(address = anchor_lang::solana_program::sysvar::slot_hashes::id())]
    pub slot_hashes: AccountInfo<'info>,
}

#[derive(Accounts)]
pub struct ClaimPrize<'info> {
    #[account(mut)]
    pub winner: Signer<'info>,

    #[account(
        seeds = [b"config"],
        bump = config.bump,
    )]
    pub config: Box<Account<'info, Config>>,

    #[account(
        mut,
        seeds = [b"lottery", config.current_round.to_le_bytes().as_ref()],
        bump,
    )]
    pub lottery: Box<Account<'info, LotteryState>>,

    /// CHECK: PDA mint authority
    #[account(
        mut,
        seeds = [b"mint_authority"],
        bump = config.mint_bump,
    )]
    pub mint_authority: AccountInfo<'info>,

    #[account(
        mut,
        seeds = [b"mint"],
        bump,
    )]
    pub mint: Box<InterfaceAccount<'info, Mint>>,

    #[account(
        mut,
        seeds = [b"vault"],
        bump = config.vault_bump,
    )]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,

    #[account(
        mut,
        token::mint = mint,
        token::authority = winner,
    )]
    pub winner_token_account: Box<InterfaceAccount<'info, TokenAccount>>,

    /// CHECK: Keeper gets 10% reward
    #[account(mut)]
    pub keeper_token_account: AccountInfo<'info>,

    #[account(
        mut,
        token::mint = mint,
        token::authority = winner,
    )]
    pub user_token_account: Box<InterfaceAccount<'info, TokenAccount>>,

    pub token_program: Program<'info, Token2022>,
}

#[derive(Accounts)]
pub struct BuyTokens<'info> {
    #[account(mut)]
    pub buyer: Signer<'info>,

    #[account(
        mut,
        seeds = [b"config"],
        bump = config.bump,
    )]
    pub config: Box<Account<'info, Config>>,

    /// CHECK: PDA mint authority
    #[account(
        mut,
        seeds = [b"mint_authority"],
        bump = config.mint_bump,
    )]
    pub mint_authority: AccountInfo<'info>,

    #[account(
        mut,
        seeds = [b"mint"],
        bump,
    )]
    pub mint: Box<InterfaceAccount<'info, Mint>>,

    #[account(
        init_if_needed,
        payer = buyer,
        associated_token::mint = mint,
        associated_token::authority = buyer,
    )]
    pub buyer_token_account: Box<InterfaceAccount<'info, TokenAccount>>,

    #[account(
        init_if_needed,
        payer = buyer,
        space = 8 + UserEntry::INIT_SPACE,
        seeds = [b"user_entry", config.current_round.to_le_bytes().as_ref(), buyer.key().as_ref()],
        bump,
    )]
    pub user_entry: Box<Account<'info, UserEntry>>,

    pub token_program: Program<'info, Token2022>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RegisterReferral<'info> {
    #[account(mut)]
    pub referrer: Signer<'info>,

    #[account(
        seeds = [b"config"],
        bump = config.bump,
    )]
    pub config: Box<Account<'info, Config>>,

    #[account(
        init_if_needed,
        payer = referrer,
        space = 8 + ReferralRecord::INIT_SPACE,
        seeds = [b"referral", referrer.key().as_ref(), buyer.key().as_ref()],
        bump,
    )]
    pub referral_record: Box<Account<'info, ReferralRecord>>,

    /// CHECK: Buyer pubkey (not a signer)
    pub buyer: AccountInfo<'info>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ClaimReferralBonus<'info> {
    #[account(mut)]
    pub referrer: Signer<'info>,

    pub config: Box<Account<'info, Config>>,

    pub lottery: Box<Account<'info, LotteryState>>,

    #[account(
        mut,
        seeds = [b"referral", referrer.key().as_ref(), referral_record.buyer.as_ref()],
        bump,
    )]
    pub referral_record: Box<Account<'info, ReferralRecord>>,

    #[account(
        init_if_needed,
        payer = referrer,
        space = 8 + UserEntry::INIT_SPACE,
        seeds = [b"user_entry", config.current_round.to_le_bytes().as_ref(), referrer.key().as_ref()],
        bump,
    )]
    pub user_entry: Box<Account<'info, UserEntry>>,

    pub system_program: Program<'info, System>,
}

// ---- Events ----

#[event]
pub struct ConfigChangePending {
    pub fee_bps: u16,
    pub timelock_seconds: u64,
    pub effective_at: u64,
}

#[event]
pub struct ResolveDelayChangePending {
    pub new_delay: u64,
    pub effective_at: u64,
}

#[event]
pub struct RoundResolved {
    pub round: u64,
    pub randomness: [u8; 32],
}

#[event]
pub struct PrizeClaimed {
    pub round: u64,
    pub winner: Pubkey,
    pub amount: u64,
}

// ---- Errors ----

#[error_code]
pub enum LottoError {
    #[msg("The program is paused")]
    Paused,
    #[msg("Timelock has not expired yet")]
    TimelockNotExpired,
    #[msg("No pending config change")]
    NoPendingChange,
    #[msg("Round is not ready yet (7 days must pass)")]
    RoundNotReady,
    #[msg("Snapshot already submitted for this round")]
    SnapshotAlreadySubmitted,
    #[msg("Snapshot not submitted yet")]
    SnapshotNotSubmitted,
    #[msg("Round already resolved")]
    AlreadyResolved,
    #[msg("Round not resolved yet")]
    NotResolved,
    #[msg("Too early to resolve (wait 24h after snapshot)")]
    TooEarly,
    #[msg("Prize already claimed")]
    AlreadyClaimed,
    #[msg("You hold no tokens")]
    NoTokens,
    #[msg("Self-referral is not allowed")]
    SelfReferral,
}
