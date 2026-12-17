import { integer, sqliteTable, text, index } from "drizzle-orm/sqlite-core";

// Monetary values are stored as 1/10,000 USD integers.
export const observations = sqliteTable("observations", {
  day: text("day").primaryKey(),
  queriedAt: text("queried_at").notNull(),
  sourceAt: text("source_at").notNull(),
  sourceUrl: text("source_url").notNull(),
  unit: text("unit").notNull(),
  total: integer("total").notNull(),
  long: integer("long").notNull(),
  short: integer("short").notNull(),
  count: integer("count").notNull(),
  evidence: text("evidence").notNull(),
});

export const collection_window = sqliteTable("collection_window", {
  id: integer("id").primaryKey(),
  nextAt: integer("next_at").notNull(),
  reason: text("reason").notNull(),
});

export const collectionAttempts = sqliteTable("collection_attempts", {
  day: text("day").primaryKey(),
  attemptedAt: text("attempted_at").notNull(),
  state: text("state").notNull(),
  attempts: integer("attempts").notNull(),
});

// One current simulation per owner. The book holds the open position and recent decisions.
export const paperAccounts = sqliteTable(
  "paper_accounts",
  {
    owner: text("owner").primaryKey(),
    account: text("account").notNull(),
    revision: text("revision").notNull(),
    snapshot: text("snapshot").notNull(),
    cursor: integer("cursor").notNull(),
    enabled: integer("enabled").notNull(),
    updated: integer("updated").notNull(),
  },
  (t) => [index("accounts_due").on(t.enabled, t.cursor)],
);
export const paperArchives = sqliteTable(
  "paper_archives",
  {
    account: text("account").primaryKey(),
    owner: text("owner").notNull(),
    snapshot: text("snapshot").notNull(),
    archived: integer("archived").notNull(),
  },
  (t) => [index("archives_owner").on(t.owner, t.archived)],
);
export const paperTrades = sqliteTable(
  "paper_trades",
  {
    id: text("id").primaryKey(),
    account: text("account").notNull(),
    opened: integer("opened").notNull(),
    payload: text("payload").notNull(),
  },
  (t) => [index("trades_account").on(t.account, t.opened)],
);
export const paperClock = sqliteTable("paper_clock", {
  id: integer("id").primaryKey(),
  hour: integer("hour").notNull(),
  next: integer("next").notNull(),
  checked: integer("checked").notNull(),
  status: text("status").notNull(),
});
