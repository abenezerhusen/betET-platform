/**
 * Performance (ADDITIVE ONLY): composite index on sports_markets(event_id,
 * market_type).
 *
 * The public board query resolves each fixture's headline + secondary market
 * prices with several correlated subqueries of the form
 *   WHERE m.event_id = ev.id AND m.market_type = '<family>'
 * (1x2, double_chance, btts, …). With only the single-column event_id index
 * each of those scanned every market row for the event and filtered in memory.
 * The composite index turns each into a direct probe, cutting board/league
 * response time. No column or data is changed; purely an index add.
 */

exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.createIndex('sports_markets', ['event_id', 'market_type'], {
    name: 'sports_markets_event_id_market_type_index',
    ifNotExists: true,
  });
};

exports.down = (pgm) => {
  pgm.dropIndex('sports_markets', ['event_id', 'market_type'], {
    name: 'sports_markets_event_id_market_type_index',
    ifNotExists: true,
  });
};
