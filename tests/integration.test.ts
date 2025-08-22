import { describe, expect, it, beforeEach } from "vitest";
import { Cl } from "@stacks/transactions";

// Test accounts
const accounts = simnet.getAccounts();
const deployer = accounts.get("deployer")!;
const admin = accounts.get("wallet_1")!;
const issuer = accounts.get("wallet_2")!;
const merchant = accounts.get("wallet_3")!;
const beneficiary1 = accounts.get("wallet_4")!;
const beneficiary2 = accounts.get("wallet_5")!;

// Contract names
const campaignRegistryContract = "campaign-registry";
const voucherNftContract = "voucher-nft";
const treasuryRouterContract = "treasury-router";

// Test constants
const sampleMerkleRoot = "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef";
const sampleProof = [
  "0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890",
  "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef"
];

describe("Aid Voucher Protocol - Integration Tests", () => {
  describe("Complete End-to-End Workflow", () => {
    it("should execute full aid distribution cycle successfully", () => {
      // === SETUP PHASE ===
      
      // 1. Create campaign
      const startBlock = simnet.blockHeight + 10;
      const endBlock = startBlock + 100;
      const redemptionEndBlock = endBlock + 50;

      const campaignResponse = simnet.callPublicFn(
        campaignRegistryContract,
        "create-campaign",
        [
          Cl.stringAscii("Emergency Food Aid 2024"),
          Cl.stringUtf8("Emergency food assistance"),
          Cl.uint(5000000), // 5M budget
          Cl.bufferFromHex(sampleMerkleRoot.slice(2)),
          Cl.uint(startBlock),
          Cl.uint(endBlock),
          Cl.uint(redemptionEndBlock),
          Cl.uint(300000), // 300K per beneficiary cap
        ],
        admin
      );

      const campaignId = 1;
      expect(campaignResponse.result).toBeOk(Cl.uint(campaignId));

      // 2. Setup roles
      simnet.callPublicFn(
        campaignRegistryContract,
        "add-role",
        [Cl.uint(campaignId), Cl.principal(issuer), Cl.bool(true), Cl.bool(false), Cl.bool(false), Cl.bool(false)],
        admin
      );

      simnet.callPublicFn(
        campaignRegistryContract,
        "add-role",
        [Cl.uint(campaignId), Cl.principal(merchant), Cl.bool(false), Cl.bool(true), Cl.bool(false), Cl.bool(false)],
        admin
      );

      // 3. Fund campaign
      simnet.callPublicFn(
        treasuryRouterContract,
        "deposit-stx",
        [Cl.uint(campaignId), Cl.uint(5000000)],
        admin
      );

      // === OPERATIONAL PHASE ===
      
      // 4. Activate campaign
      simnet.mineEmptyBlocks(15);

      // 5. Verify beneficiary
      const proof = sampleProof.map(p => Cl.bufferFromHex(p.slice(2)));
      const verifyResponse = simnet.callPublicFn(
        campaignRegistryContract,
        "verify-beneficiary",
        [Cl.uint(campaignId), Cl.principal(beneficiary1), Cl.list(proof)],
        issuer
      );
      expect(verifyResponse.result).toBeOk(Cl.bool(true));

      // 6. Issue voucher
      const expiry = simnet.blockHeight + 200;
      const mintResponse = simnet.callPublicFn(
        voucherNftContract,
        "mint-voucher",
        [
          Cl.principal(beneficiary1),
          Cl.uint(campaignId),
          Cl.uint(250000),
          Cl.uint(expiry),
          Cl.stringAscii("emergency-food"),
        ],
        issuer
      );

      const voucherId = 1;
      expect(mintResponse.result).toBeOk(Cl.uint(voucherId));

      // 7. Transfer voucher to merchant
      const transferResponse = simnet.callPublicFn(
        voucherNftContract,
        "transfer",
        [Cl.uint(voucherId), Cl.principal(beneficiary1), Cl.principal(merchant)],
        beneficiary1
      );
      expect(transferResponse.result).toBeOk(Cl.bool(true));

      // 8. Redeem voucher
      const redeemResponse = simnet.callPublicFn(
        treasuryRouterContract,
        "redeem-voucher-stx",
        [Cl.uint(voucherId), Cl.uint(250000)],
        merchant
      );
      expect(redeemResponse.result).toBeOk();

      // === VERIFICATION PHASE ===
      
      // 9. Verify final state
      const isSpent = simnet.callReadOnlyFn(
        voucherNftContract,
        "is-spent",
        [Cl.uint(voucherId)],
        deployer
      );
      expect(isSpent.result).toBeBool(true);

      const campaign = simnet.callReadOnlyFn(
        campaignRegistryContract,
        "get-campaign",
        [Cl.uint(campaignId)],
        deployer
      );
      const campaignData = Cl.unwrap(campaign.result);
      expect(Cl.unwrap(campaignData, "spent")).toBeUint(250000);

      const merchantEarnings = simnet.callReadOnlyFn(
        treasuryRouterContract,
        "get-merchant-earnings",
        [Cl.uint(campaignId), Cl.principal(merchant)],
        deployer
      );
      expect(merchantEarnings.result).toBeSome();
    });
  });

  describe("Partial Redemption Workflow", () => {
    let campaignId: number;
    let voucherId: number;

    beforeEach(() => {
      // Setup campaign
      const startBlock = simnet.blockHeight + 10;
      const endBlock = startBlock + 100;
      const redemptionEndBlock = endBlock + 50;

      simnet.callPublicFn(
        campaignRegistryContract,
        "create-campaign",
        [
          Cl.stringAscii("Partial Test"),
          Cl.stringUtf8("Testing partial redemptions"),
          Cl.uint(2000000),
          Cl.bufferFromHex(sampleMerkleRoot.slice(2)),
          Cl.uint(startBlock),
          Cl.uint(endBlock),
          Cl.uint(redemptionEndBlock),
          Cl.uint(500000),
        ],
        admin
      );

      campaignId = 1;

      simnet.callPublicFn(
        campaignRegistryContract,
        "add-role",
        [Cl.uint(campaignId), Cl.principal(issuer), Cl.bool(true), Cl.bool(false), Cl.bool(false), Cl.bool(false)],
        admin
      );

      simnet.callPublicFn(
        treasuryRouterContract,
        "deposit-stx",
        [Cl.uint(campaignId), Cl.uint(2000000)],
        admin
      );

      simnet.mineEmptyBlocks(15);

      // Mint and transfer voucher
      const expiry = simnet.blockHeight + 200;
      simnet.callPublicFn(
        voucherNftContract,
        "mint-voucher",
        [Cl.principal(beneficiary1), Cl.uint(campaignId), Cl.uint(300000), Cl.uint(expiry), Cl.stringAscii("partial")],
        issuer
      );

      voucherId = 1;

      simnet.callPublicFn(
        voucherNftContract,
        "transfer",
        [Cl.uint(voucherId), Cl.principal(beneficiary1), Cl.principal(merchant)],
        beneficiary1
      );
    });

    it("should handle multiple partial redemptions correctly", () => {
      // First partial redemption
      const redeem1 = simnet.callPublicFn(
        treasuryRouterContract,
        "redeem-voucher-stx",
        [Cl.uint(voucherId), Cl.uint(100000)],
        merchant
      );
      expect(redeem1.result).toBeOk();

      // Check remaining value
      let remaining = simnet.callReadOnlyFn(
        voucherNftContract,
        "get-remaining-value",
        [Cl.uint(voucherId)],
        deployer
      );
      expect(remaining.result).toBeUint(200000);

      // Second partial redemption
      const redeem2 = simnet.callPublicFn(
        treasuryRouterContract,
        "redeem-voucher-stx",
        [Cl.uint(voucherId), Cl.uint(150000)],
        merchant
      );
      expect(redeem2.result).toBeOk();

      // Final redemption
      const redeem3 = simnet.callPublicFn(
        treasuryRouterContract,
        "redeem-voucher-stx",
        [Cl.uint(voucherId), Cl.uint(50000)],
        merchant
      );
      expect(redeem3.result).toBeOk();

      // Voucher should be fully spent
      const isSpent = simnet.callReadOnlyFn(
        voucherNftContract,
        "is-spent",
        [Cl.uint(voucherId)],
        deployer
      );
      expect(isSpent.result).toBeBool(true);
    });
  });

  describe("Emergency Controls", () => {
    let campaignId: number;

    beforeEach(() => {
      const startBlock = simnet.blockHeight + 10;
      const endBlock = startBlock + 100;
      const redemptionEndBlock = endBlock + 50;

      simnet.callPublicFn(
        campaignRegistryContract,
        "create-campaign",
        [
          Cl.stringAscii("Emergency Test"),
          Cl.stringUtf8("Testing emergency controls"),
          Cl.uint(1000000),
          Cl.bufferFromHex(sampleMerkleRoot.slice(2)),
          Cl.uint(startBlock),
          Cl.uint(endBlock),
          Cl.uint(redemptionEndBlock),
          Cl.uint(200000),
        ],
        admin
      );

      campaignId = 1;

      simnet.callPublicFn(
        campaignRegistryContract,
        "add-role",
        [Cl.uint(campaignId), Cl.principal(issuer), Cl.bool(true), Cl.bool(false), Cl.bool(false), Cl.bool(false)],
        admin
      );

      simnet.callPublicFn(
        treasuryRouterContract,
        "deposit-stx",
        [Cl.uint(campaignId), Cl.uint(1000000)],
        admin
      );

      simnet.mineEmptyBlocks(15);
    });

    it("should handle system pause correctly", () => {
      // Pause system
      const pauseResponse = simnet.callPublicFn(
        campaignRegistryContract,
        "pause-system",
        [],
        deployer
      );
      expect(pauseResponse.result).toBeOk(Cl.bool(true));

      // Try to mint voucher while paused
      const expiry = simnet.blockHeight + 200;
      const mintResponse = simnet.callPublicFn(
        voucherNftContract,
        "mint-voucher",
        [Cl.principal(beneficiary1), Cl.uint(campaignId), Cl.uint(100000), Cl.uint(expiry), Cl.stringAscii("paused")],
        issuer
      );

      expect(mintResponse.result).toBeErr(Cl.uint(1007)); // ERR-SYSTEM-PAUSED

      // Unpause and retry
      simnet.callPublicFn(
        campaignRegistryContract,
        "unpause-system",
        [],
        deployer
      );

      const mintResponse2 = simnet.callPublicFn(
        voucherNftContract,
        "mint-voucher",
        [Cl.principal(beneficiary1), Cl.uint(campaignId), Cl.uint(100000), Cl.uint(expiry), Cl.stringAscii("unpaused")],
        issuer
      );
      expect(mintResponse2.result).toBeOk(Cl.uint(1));
    });
  });

  describe("Cross-Contract Invariants", () => {
    it("should maintain balance conservation", () => {
      // Setup
      const startBlock = simnet.blockHeight + 10;
      const endBlock = startBlock + 100;
      const redemptionEndBlock = endBlock + 50;

      simnet.callPublicFn(
        campaignRegistryContract,
        "create-campaign",
        [
          Cl.stringAscii("Balance Test"),
          Cl.stringUtf8("Testing balance conservation"),
          Cl.uint(1000000),
          Cl.bufferFromHex(sampleMerkleRoot.slice(2)),
          Cl.uint(startBlock),
          Cl.uint(endBlock),
          Cl.uint(redemptionEndBlock),
          Cl.uint(300000),
        ],
        admin
      );

      const campaignId = 1;

      simnet.callPublicFn(
        campaignRegistryContract,
        "add-role",
        [Cl.uint(campaignId), Cl.principal(issuer), Cl.bool(true), Cl.bool(false), Cl.bool(false), Cl.bool(false)],
        admin
      );

      simnet.callPublicFn(
        treasuryRouterContract,
        "deposit-stx",
        [Cl.uint(campaignId), Cl.uint(1000000)],
        admin
      );

      simnet.mineEmptyBlocks(15);

      // Get initial balance
      const initialBalance = simnet.callReadOnlyFn(
        treasuryRouterContract,
        "get-campaign-balance",
        [Cl.uint(campaignId)],
        deployer
      );
      const initialAmount = Cl.unwrap(Cl.unwrap(initialBalance.result), "stx-balance");

      // Mint, transfer, and redeem voucher
      const expiry = simnet.blockHeight + 200;
      simnet.callPublicFn(
        voucherNftContract,
        "mint-voucher",
        [Cl.principal(beneficiary1), Cl.uint(campaignId), Cl.uint(200000), Cl.uint(expiry), Cl.stringAscii("balance")],
        issuer
      );

      simnet.callPublicFn(
        voucherNftContract,
        "transfer",
        [Cl.uint(1), Cl.principal(beneficiary1), Cl.principal(merchant)],
        beneficiary1
      );

      const redeemResponse = simnet.callPublicFn(
        treasuryRouterContract,
        "redeem-voucher-stx",
        [Cl.uint(1), Cl.uint(200000)],
        merchant
      );

      // Verify balance conservation
      const finalBalance = simnet.callReadOnlyFn(
        treasuryRouterContract,
        "get-campaign-balance",
        [Cl.uint(campaignId)],
        deployer
      );
      const finalAmount = Cl.unwrap(Cl.unwrap(finalBalance.result), "stx-balance");

      const redeemResult = Cl.unwrap(redeemResponse.result);
      const netRedeemed = Cl.unwrap(redeemResult, "net-received");
      const feesPaid = Cl.unwrap(redeemResult, "fee-paid");

      // Balance equation: initial - net_redeemed - fees = final
      expect(finalAmount).toBeUint(initialAmount - netRedeemed - feesPaid);
    });

    it("should prevent double spending", () => {
      // Setup campaign and voucher
      const startBlock = simnet.blockHeight + 10;
      const endBlock = startBlock + 100;
      const redemptionEndBlock = endBlock + 50;

      simnet.callPublicFn(
        campaignRegistryContract,
        "create-campaign",
        [
          Cl.stringAscii("Double Spend Test"),
          Cl.stringUtf8("Testing double spend prevention"),
          Cl.uint(1000000),
          Cl.bufferFromHex(sampleMerkleRoot.slice(2)),
          Cl.uint(startBlock),
          Cl.uint(endBlock),
          Cl.uint(redemptionEndBlock),
          Cl.uint(300000),
        ],
        admin
      );

      const campaignId = 1;

      simnet.callPublicFn(
        campaignRegistryContract,
        "add-role",
        [Cl.uint(campaignId), Cl.principal(issuer), Cl.bool(true), Cl.bool(false), Cl.bool(false), Cl.bool(false)],
        admin
      );

      simnet.callPublicFn(
        treasuryRouterContract,
        "deposit-stx",
        [Cl.uint(campaignId), Cl.uint(1000000)],
        admin
      );

      simnet.mineEmptyBlocks(15);

      // Mint and transfer voucher
      const expiry = simnet.blockHeight + 200;
      simnet.callPublicFn(
        voucherNftContract,
        "mint-voucher",
        [Cl.principal(beneficiary1), Cl.uint(campaignId), Cl.uint(150000), Cl.uint(expiry), Cl.stringAscii("double-spend")],
        issuer
      );

      simnet.callPublicFn(
        voucherNftContract,
        "transfer",
        [Cl.uint(1), Cl.principal(beneficiary1), Cl.principal(merchant)],
        beneficiary1
      );

      // First redemption
      const redeem1 = simnet.callPublicFn(
        treasuryRouterContract,
        "redeem-voucher-stx",
        [Cl.uint(1), Cl.uint(150000)],
        merchant
      );
      expect(redeem1.result).toBeOk();

      // Attempt second redemption - should fail
      const redeem2 = simnet.callPublicFn(
        treasuryRouterContract,
        "redeem-voucher-stx",
        [Cl.uint(1), Cl.uint(50000)],
        merchant
      );
      expect(redeem2.result).toBeErr(Cl.uint(3011)); // ERR-VOUCHER-ALREADY-SPENT

      // Attempt transfer of spent voucher - should fail
      const transfer = simnet.callPublicFn(
        voucherNftContract,
        "transfer",
        [Cl.uint(1), Cl.principal(merchant), Cl.principal(beneficiary2)],
        merchant
      );
      expect(transfer.result).toBeErr(Cl.uint(2007)); // ERR-TRANSFER-RESTRICTED
    });
  });

  describe("Multi-Campaign Scenarios", () => {
    it("should handle multiple campaigns independently", () => {
      const startBlock = simnet.blockHeight + 10;
      const endBlock = startBlock + 100;
      const redemptionEndBlock = endBlock + 50;

      // Create two campaigns
      const campaign1Response = simnet.callPublicFn(
        campaignRegistryContract,
        "create-campaign",
        [
          Cl.stringAscii("Campaign 1"),
          Cl.stringUtf8("First campaign"),
          Cl.uint(1000000),
          Cl.bufferFromHex(sampleMerkleRoot.slice(2)),
          Cl.uint(startBlock),
          Cl.uint(endBlock),
          Cl.uint(redemptionEndBlock),
          Cl.uint(200000),
        ],
        admin
      );

      const campaign2Response = simnet.callPublicFn(
        campaignRegistryContract,
        "create-campaign",
        [
          Cl.stringAscii("Campaign 2"),
          Cl.stringUtf8("Second campaign"),
          Cl.uint(2000000),
          Cl.bufferFromHex(sampleMerkleRoot.slice(2)),
          Cl.uint(startBlock),
          Cl.uint(endBlock),
          Cl.uint(redemptionEndBlock),
          Cl.uint(300000),
        ],
        admin
      );

      expect(campaign1Response.result).toBeOk(Cl.uint(1));
      expect(campaign2Response.result).toBeOk(Cl.uint(2));

      // Setup both campaigns
      simnet.callPublicFn(
        campaignRegistryContract,
        "add-role",
        [Cl.uint(1), Cl.principal(issuer), Cl.bool(true), Cl.bool(false), Cl.bool(false), Cl.bool(false)],
        admin
      );

      simnet.callPublicFn(
        campaignRegistryContract,
        "add-role",
        [Cl.uint(2), Cl.principal(issuer), Cl.bool(true), Cl.bool(false), Cl.bool(false), Cl.bool(false)],
        admin
      );

      // Fund both campaigns
      simnet.callPublicFn(
        treasuryRouterContract,
        "deposit-stx",
        [Cl.uint(1), Cl.uint(1000000)],
        admin
      );

      simnet.callPublicFn(
        treasuryRouterContract,
        "deposit-stx",
        [Cl.uint(2), Cl.uint(2000000)],
        admin
      );

      simnet.mineEmptyBlocks(15);

      // Issue vouchers for both campaigns
      const expiry = simnet.blockHeight + 200;
      
      const voucher1Response = simnet.callPublicFn(
        voucherNftContract,
        "mint-voucher",
        [Cl.principal(beneficiary1), Cl.uint(1), Cl.uint(150000), Cl.uint(expiry), Cl.stringAscii("camp1")],
        issuer
      );
      expect(voucher1Response.result).toBeOk(Cl.uint(1));

      const voucher2Response = simnet.callPublicFn(
        voucherNftContract,
        "mint-voucher",
        [Cl.principal(beneficiary2), Cl.uint(2), Cl.uint(250000), Cl.uint(expiry), Cl.stringAscii("camp2")],
        issuer
      );
      expect(voucher2Response.result).toBeOk(Cl.uint(2));

      // Verify campaigns have independent state
      const campaign1 = simnet.callReadOnlyFn(
        campaignRegistryContract,
        "get-campaign",
        [Cl.uint(1)],
        deployer
      );
      const campaign1Data = Cl.unwrap(campaign1.result);
      expect(Cl.unwrap(campaign1Data, "spent")).toBeUint(150000);

      const campaign2 = simnet.callReadOnlyFn(
        campaignRegistryContract,
        "get-campaign",
        [Cl.uint(2)],
        deployer
      );
      const campaign2Data = Cl.unwrap(campaign2.result);
      expect(Cl.unwrap(campaign2Data, "spent")).toBeUint(250000);
    });
  });
});