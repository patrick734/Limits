/**
 * Every setting for the Limits site lives here. Until the router's address is set, the site shows its pre-launch state.
 */

export const SITE = {
  brand: {
    name: "Limits",
    ticker: "LIMIT",
    tagline: "Limit buys, take-profits and stop-losses for any Montra coin on Elysium. Filled through the coin's pool only at your price, by anyone, for a bounty.",
  },

  /** On-chain addresses on Elysium mainnet (chain 99901). Empty = not deployed yet. */
  addresses: {
    limits: "0xe611685cBB2fFb9A635DD415fC5C63E79FF4c572" as `0x${string}` | "",
    feeVault: "0xBb7efc1567D33F283C119F3E0D640F84612A9af0" as `0x${string}` | "",
    /** The $LIMIT token, once launched on Montra. */
    token: "0x4a003af06989015abe537c0eb2c68f71852bed6b" as `0x${string}` | "",
  },
  /** Block Limits was deployed at. */
  deployBlock: 15495246,

  /** ElyNames on Elysium, for showing names next to wallets. */
  elyNames: {
    resolver: "0xa4E247B5ACE7c8dCD0215018B296e6FBE2AD0B25" as `0x${string}`,
    reverse: "0xCa82F7456C08E7412F5F861D1eBA488428D9f283" as `0x${string}`,
  },

  /** How ipfs:// links (coin metadata and images) are fetched. */
  ipfsGateway: "https://ipfs.io/ipfs/",
  /** Quick picks for an order's size in HYPE (buys). */
  buyAmounts: ["0.1", "0.5", "1", "5"],
  /** Quick picks for targets, in percent away from the current price. */
  buyDips: [5, 10, 20, 30],
  takeProfits: [10, 25, 50, 100],
  stopDrops: [10, 20, 30],
  /** How far below the stop price a stop-loss may still sell (its floor), in percent. */
  stopFloors: [5, 10, 20],
  /** Quick picks for the bounty paid to whoever fills, in HYPE. */
  bounties: ["0.002", "0.005", "0.01"],
  /** Quick picks for how long an order lasts, in days (0 = until cancelled). */
  expiries: [1, 7, 30, 0],
  /** How many of the latest orders the "ready to fill" board checks. */
  boardSize: 60,

  links: {
    /** The site's own address: share cards and links on X point here. NEXT_PUBLIC_SITE_URL overrides it. */
    site: process.env.NEXT_PUBLIC_SITE_URL || "https://limits.example",
    montraTrade: "https://montramarkets.xyz",
    x: "",
    telegram: "",
  },
} as const;

/** Elysium mainnet (Kinetiq's Hyperliquid L2). */
export const ELYSIUM = {
  id: 99901,
  name: "Elysium",
  rpc: process.env.NEXT_PUBLIC_ELYSIUM_RPC_URL || "https://rpc.elysium.kinetiq.xyz",
  explorer: "https://elysium.kinetiq.xyz/explorer",
  multicall3: "0xcA11bde05977b3631167028862bE2a173976CA11" as `0x${string}`,
} as const;

/** Live once the router is set. */
export const IS_LIVE = Boolean(SITE.addresses.limits);
