/**
 * Pascal Games (BetConstruct RGS) — wallet mapping + idempotency ledger.
 *
 * BetConstruct's casino integration is the MIRROR IMAGE of our generic
 * external-game webhook: WE host the wallet and the RGS calls our endpoints
 * (Authentication / GetBalance / Withdraw / Deposit / WithdrawAndDeposit /
 * Rollback). That protocol has two hard requirements our existing schema
 * cannot satisfy, so this migration adds exactly two tables and NOTHING else
 * (Golden Race, the generic external_game_* tables, and every other provider
 * are completely untouched):
 *
 *   1) betconstruct_players
 *        RGS identifies players by a 32-bit integer `PlayerId`, but our users
 *        are UUIDs. This table assigns each (tenant, user) a stable Int32
 *        PlayerId (unique across the whole platform, because we integrate as a
 *        single partner / OperatorId) and records the player's wallet currency.
 *        Authentication resolves the launch token → user → PlayerId and returns
 *        it; every later wallet call carries that PlayerId back to us.
 *
 *   2) betconstruct_transactions
 *        An append-only ledger that (a) is the source of the Int64
 *        `PlatformTransactionId` we must return to RGS, and (b) enforces the
 *        documented idempotency rules keyed by `RGSTransactionId`:
 *          - a repeated Withdraw / WithdrawAndDeposit  → error 110
 *          - a repeated Deposit                        → error 111
 *          - a repeated Rollback                       → success (no-op)
 *          - a Rollback of an unknown transaction      → error 107
 *        The actual money movement still lands on `wallets` + the main
 *        `transactions` table (type external_game_bet / external_game_win) for
 *        reporting parity with the generic flow; this ledger sits alongside it
 *        purely for PlatformTransactionId issuance + idempotency + rollback
 *        lookup.
 *
 * Both tables are tenant-scoped under RLS (same policy shape as
 * external_game_sessions). The wallet endpoints resolve the player with
 * bypass-RLS (the RGS request carries no tenant context), exactly like the
 * existing /hooks webhook does.
 */

exports.shorthands = undefined;

exports.up = (pgm) => {
  /* ------------------------------------------------------------------ */
  /* 1) betconstruct_players — Int32 PlayerId ↔ UUID user mapping         */
  /* ------------------------------------------------------------------ */

  // Dedicated Int32 sequence so PlayerId can never exceed RGS's Int32 bound.
  pgm.sql(
    `CREATE SEQUENCE IF NOT EXISTS betconstruct_player_id_seq
       AS integer MINVALUE 1 MAXVALUE 2147483647 START 1`
  );

  pgm.createTable('betconstruct_players', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    tenant_id: {
      type: 'uuid',
      notNull: true,
      references: 'tenants(id)',
      onDelete: 'CASCADE',
    },
    user_id: {
      type: 'uuid',
      notNull: true,
      references: 'users(id)',
      onDelete: 'CASCADE',
    },
    // The 32-bit integer PlayerId handed to RGS. Globally unique (single
    // partner integration), assigned on first launch.
    player_id: {
      type: 'integer',
      notNull: true,
      unique: true,
      default: pgm.func("nextval('betconstruct_player_id_seq')"),
    },
    currency: { type: 'varchar(3)', notNull: true, default: 'ETB' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });

  // The sequence is owned by the column so a table drop cleans it up.
  pgm.sql(
    `ALTER SEQUENCE betconstruct_player_id_seq OWNED BY betconstruct_players.player_id`
  );

  pgm.addConstraint('betconstruct_players', 'betconstruct_players_tenant_user_unique', {
    unique: ['tenant_id', 'user_id'],
  });
  pgm.createIndex('betconstruct_players', 'user_id');
  pgm.createIndex('betconstruct_players', 'tenant_id');

  pgm.sql(`ALTER TABLE betconstruct_players ENABLE ROW LEVEL SECURITY`);
  pgm.sql(`ALTER TABLE betconstruct_players FORCE ROW LEVEL SECURITY`);
  pgm.sql(`
    CREATE POLICY betconstruct_players_tenant_isolation ON betconstruct_players
    FOR ALL
    USING (app_is_bypass_rls() OR tenant_id = get_tenant_context())
    WITH CHECK (app_is_bypass_rls() OR tenant_id = get_tenant_context());
  `);

  /* ------------------------------------------------------------------ */
  /* 2) betconstruct_transactions — PlatformTransactionId + idempotency  */
  /* ------------------------------------------------------------------ */
  pgm.createTable('betconstruct_transactions', {
    // The Int64 PlatformTransactionId returned to RGS. bigserial == bigint
    // backed by an identity sequence.
    platform_transaction_id: { type: 'bigserial', primaryKey: true },
    tenant_id: {
      type: 'uuid',
      notNull: true,
      references: 'tenants(id)',
      onDelete: 'CASCADE',
    },
    provider_id: {
      type: 'uuid',
      notNull: true,
      references: 'external_game_providers(id)',
      onDelete: 'CASCADE',
    },
    user_id: {
      type: 'uuid',
      notNull: true,
      references: 'users(id)',
      onDelete: 'CASCADE',
    },
    // RGS PlayerId (Int32) retained for traceability / support lookups.
    player_id: { type: 'integer', notNull: true },
    // Which wallet operation produced this ledger row.
    kind: { type: 'varchar(24)', notNull: true },
    // The RGSTransactionId of THIS operation (idempotency key for money ops).
    rgs_transaction_id: { type: 'varchar(100)', notNull: true },
    // For Rollback: the RGSTransactionId of the original transaction being
    // cancelled. Null for plain bet/win operations.
    related_rgs_transaction_id: { type: 'varchar(100)' },
    game_id: { type: 'varchar(100)' },
    round_id: { type: 'varchar(100)' },
    // BetConstruct TypeId (-9 Tip, -1 bet, 0 DoBetWin, 1 win, 9 Cashback).
    type_id: { type: 'integer' },
    // Primary / net amount for the operation. For WithdrawAndDeposit the two
    // legs are also broken out below. Decimal(18,4) per spec.
    amount: { type: 'numeric(18,4)', notNull: true, default: 0 },
    withdraw_amount: { type: 'numeric(18,4)' },
    deposit_amount: { type: 'numeric(18,4)' },
    currency: { type: 'varchar(3)', notNull: true, default: 'ETB' },
    // 'completed' | 'rolled_back' | 'failed'
    status: { type: 'varchar(20)', notNull: true, default: 'completed' },
    // Links back to transactions.reference(s) written for reporting parity.
    wallet_reference: { type: 'varchar(160)' },
    metadata: { type: 'jsonb', notNull: true, default: pgm.func("'{}'::jsonb") },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });

  pgm.addConstraint('betconstruct_transactions', 'betconstruct_transactions_kind_check', {
    check:
      "kind IN ('withdraw','deposit','withdraw_and_deposit','rollback')",
  });
  pgm.addConstraint('betconstruct_transactions', 'betconstruct_transactions_status_check', {
    check: "status IN ('completed','rolled_back','failed')",
  });

  // Idempotency for MONEY operations: a second Withdraw/Deposit/WD with the
  // same RGSTransactionId must be detected (→ 110 / 111). Rollback rows are
  // excluded (a rollback legitimately references an existing RGSTransactionId;
  // its idempotency is enforced in code via the original row's status).
  pgm.createIndex(
    'betconstruct_transactions',
    ['provider_id', 'rgs_transaction_id'],
    {
      name: 'betconstruct_transactions_money_idem',
      unique: true,
      where: "kind <> 'rollback'",
    }
  );
  // Fast rollback lookup by the original transaction it cancels.
  pgm.createIndex('betconstruct_transactions', ['provider_id', 'related_rgs_transaction_id'], {
    name: 'betconstruct_transactions_related_idx',
  });
  pgm.createIndex('betconstruct_transactions', 'user_id');
  pgm.createIndex('betconstruct_transactions', 'tenant_id');

  pgm.sql(`ALTER TABLE betconstruct_transactions ENABLE ROW LEVEL SECURITY`);
  pgm.sql(`ALTER TABLE betconstruct_transactions FORCE ROW LEVEL SECURITY`);
  pgm.sql(`
    CREATE POLICY betconstruct_transactions_tenant_isolation ON betconstruct_transactions
    FOR ALL
    USING (app_is_bypass_rls() OR tenant_id = get_tenant_context())
    WITH CHECK (app_is_bypass_rls() OR tenant_id = get_tenant_context());
  `);
};

exports.down = (pgm) => {
  pgm.sql(
    `DROP POLICY IF EXISTS betconstruct_transactions_tenant_isolation ON betconstruct_transactions`
  );
  pgm.dropTable('betconstruct_transactions');

  pgm.sql(
    `DROP POLICY IF EXISTS betconstruct_players_tenant_isolation ON betconstruct_players`
  );
  // Sequence is OWNED BY the column and is dropped with the table.
  pgm.dropTable('betconstruct_players');
};
