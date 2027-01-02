/**
 * Golden Race / Spinmatic (SoftQuo seamless wallet) — player mapping + ledger.
 *
 * SoftQuo's casino integration is a SEAMLESS WALLET: SoftQuo calls OUR wallet
 * endpoints (login / balance / debit / credit / rollback / logout) for every
 * money operation. This is a DIFFERENT provider from BetConstruct (Pascal
 * Games) and is built completely alongside it — this migration adds exactly two
 * NEW tables and touches nothing that already exists (betconstruct_*, the
 * generic external_game_* tables, wallets, transactions are all untouched):
 *
 *   1) softquo_players
 *        SoftQuo identifies players by a stable `playerId`, but our users are
 *        UUIDs. This table assigns each (tenant, user) a stable integer player
 *        id (unique across the platform — we integrate as a single partner /
 *        siteId) and records the player's wallet currency. `login` resolves the
 *        launch token → user → playerId and returns it; later wallet calls
 *        carry that playerId back to us.
 *
 *   2) softquo_transactions
 *        An append-only ledger that enforces SoftQuo's idempotency rules keyed
 *        by `transaction_id`:
 *          - a repeated debit / credit            → error 116 (already exists)
 *          - a rollback of an unknown transaction → error 117 (does not exist)
 *          - a repeated rollback                  → success (no-op)
 *        The actual money still moves on `wallets.balance` and is mirrored into
 *        the main `transactions` table (type external_game_bet / _win) for
 *        reporting parity — exactly like the BetConstruct flow — but with its
 *        OWN reference prefix (`sq:`) so the two providers never collide.
 *
 * Both tables are tenant-scoped under RLS (same policy shape as
 * betconstruct_*). The wallet endpoints resolve the player with bypass-RLS (the
 * SoftQuo request carries no tenant context), exactly like the other webhooks.
 */

exports.shorthands = undefined;

exports.up = (pgm) => {
  /* ------------------------------------------------------------------ */
  /* 1) softquo_players — integer playerId ↔ UUID user mapping           */
  /* ------------------------------------------------------------------ */
  pgm.sql(
    `CREATE SEQUENCE IF NOT EXISTS softquo_player_id_seq
       AS bigint MINVALUE 1 START 1`
  );

  pgm.createTable('softquo_players', {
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
    // The stable playerId handed to SoftQuo. Globally unique (single partner /
    // siteId integration), assigned on first launch.
    player_id: {
      type: 'bigint',
      notNull: true,
      unique: true,
      default: pgm.func("nextval('softquo_player_id_seq')"),
    },
    currency: { type: 'varchar(3)', notNull: true, default: 'ETB' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });

  pgm.sql(`ALTER SEQUENCE softquo_player_id_seq OWNED BY softquo_players.player_id`);

  pgm.addConstraint('softquo_players', 'softquo_players_tenant_user_unique', {
    unique: ['tenant_id', 'user_id'],
  });
  pgm.createIndex('softquo_players', 'user_id');
  pgm.createIndex('softquo_players', 'tenant_id');

  pgm.sql(`ALTER TABLE softquo_players ENABLE ROW LEVEL SECURITY`);
  pgm.sql(`ALTER TABLE softquo_players FORCE ROW LEVEL SECURITY`);
  pgm.sql(`
    CREATE POLICY softquo_players_tenant_isolation ON softquo_players
    FOR ALL
    USING (app_is_bypass_rls() OR tenant_id = get_tenant_context())
    WITH CHECK (app_is_bypass_rls() OR tenant_id = get_tenant_context());
  `);

  /* ------------------------------------------------------------------ */
  /* 2) softquo_transactions — idempotency + rollback lookup            */
  /* ------------------------------------------------------------------ */
  pgm.createTable('softquo_transactions', {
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
    player_id: { type: 'bigint', notNull: true },
    // 'debit' | 'credit' | 'rollback'
    kind: { type: 'varchar(24)', notNull: true },
    // SoftQuo transactionId of THIS operation (idempotency key for money ops).
    transaction_id: { type: 'varchar(120)', notNull: true },
    // SoftQuo gameCycle (round) grouping this transaction.
    game_cycle: { type: 'varchar(120)' },
    game_id: { type: 'varchar(60)' },
    // SoftQuo transactionCategory (e.g. bet/win/…), stored verbatim.
    transaction_category: { type: 'varchar(60)' },
    // Signed net amount for the operation. Decimal(18,2) per SoftQuo (2 dp).
    amount: { type: 'numeric(18,2)', notNull: true, default: 0 },
    currency: { type: 'varchar(3)', notNull: true, default: 'ETB' },
    // 'completed' | 'rolled_back' | 'failed'
    status: { type: 'varchar(20)', notNull: true, default: 'completed' },
    // Links back to transactions.reference written for reporting parity.
    wallet_reference: { type: 'varchar(160)' },
    metadata: { type: 'jsonb', notNull: true, default: pgm.func("'{}'::jsonb") },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });

  pgm.addConstraint('softquo_transactions', 'softquo_transactions_kind_check', {
    check: "kind IN ('debit','credit','rollback')",
  });
  pgm.addConstraint('softquo_transactions', 'softquo_transactions_status_check', {
    check: "status IN ('completed','rolled_back','failed')",
  });

  // Idempotency for MONEY operations: a second debit/credit with the same
  // transactionId must be detected (→ 116). Rollback rows are excluded (a
  // rollback legitimately references an existing transactionId; its idempotency
  // is enforced in code via the original row's status).
  pgm.createIndex('softquo_transactions', ['provider_id', 'transaction_id'], {
    name: 'softquo_transactions_money_idem',
    unique: true,
    where: "kind <> 'rollback'",
  });
  // Fast lookup by game cycle (round) for rollback / support.
  pgm.createIndex('softquo_transactions', ['provider_id', 'game_cycle'], {
    name: 'softquo_transactions_cycle_idx',
  });
  pgm.createIndex('softquo_transactions', 'user_id');
  pgm.createIndex('softquo_transactions', 'tenant_id');

  pgm.sql(`ALTER TABLE softquo_transactions ENABLE ROW LEVEL SECURITY`);
  pgm.sql(`ALTER TABLE softquo_transactions FORCE ROW LEVEL SECURITY`);
  pgm.sql(`
    CREATE POLICY softquo_transactions_tenant_isolation ON softquo_transactions
    FOR ALL
    USING (app_is_bypass_rls() OR tenant_id = get_tenant_context())
    WITH CHECK (app_is_bypass_rls() OR tenant_id = get_tenant_context());
  `);
};

exports.down = (pgm) => {
  pgm.sql(
    `DROP POLICY IF EXISTS softquo_transactions_tenant_isolation ON softquo_transactions`
  );
  pgm.dropTable('softquo_transactions');

  pgm.sql(`DROP POLICY IF EXISTS softquo_players_tenant_isolation ON softquo_players`);
  pgm.dropTable('softquo_players');
};
