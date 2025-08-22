import { describe, expect, it, beforeEach } from "vitest";
import { Cl } from "@stacks/transactions";

// Test accounts
const accounts = simnet.getAccounts();
const deployer = accounts.get("deployer")!;
const wallet1 = accounts.get("wallet_1")!;
const wallet2 = accounts.get("wallet_2")!;
const wallet3 = accounts.get("wallet_3")!;
const wallet4 = accounts.get("wallet_4")!;

// Contract names
const campaignRegistryContract = "campaign-registry";
const voucherNftContract = "voucher-nft";
const treasuryRouterContract = "treasury-router";

// Test constants
const sampleMerkleRoot = "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef";

describe("Treasury Router Contract", () => {
  let campaignId: number;

  beforeEach(() => {
    // Create a test campaign
    const startBlock = simnet.blockHeight + 10;
    const endBlock = startBlock + 100;
    const redemptionEndBlock = endBlock + 50;

    const campaignResponse = simnet.callPublicFn(
      campaignRegistryContract,
      "create-campaign",
      [
        Cl.stringAscii("Treasury Test Campaign"),
        Cl.stringUtf8("Campaign for treasury testing"),
        Cl.uint(5000000), // 5M budget
        Cl.bufferFromHex(sampleMerkleRoot.slice(2)),
        Cl.uint(startBlock),
        Cl.uint(endBlock),
        Cl.uint(redemptionEndBlock),
        Cl.uint(100000), // 100K per beneficiary cap
      ],
      deployer
    );

    campaignId = 1;
    expect(campaignResponse.result).toBeOk(Cl.uint(campaignId));
  });

  describe("STX Deposits", () => {
    it("should allow STX deposits to campaign", () => {
      const depositAmount = 1000000; // 1M microSTX

      const response = simnet.callPublicFn(
        treasuryRouterContract,
        "deposit-stx",
        [Cl.uint(campaignId), Cl.uint(depositAmount)],
        deployer
      );

      expect(response.result).toBeOk(Cl.bool(true));

      // Check campaign balance
      const balance = simnet.callReadOnlyFn(
        treasuryRouterContract,
        "get-campaign-balance",
        [Cl.uint(campaignId)],
        deployer
      );

      expect(balance.result).toBeSome();
      const balanceData = Cl.unwrap(balance.result);
      expect(Cl.unwrap(balanceData, "stx-balance")).toBeUint(depositAmount);
    });

    it("should fail to deposit zero amount", () => {
      const response = simnet.callPublicFn(
        treasuryRouterContract,
        "deposit-stx",
        [Cl.uint(campaignId), Cl.uint(0)],
        deployer
      );

      expect(response.result).toBeErr(Cl.uint(3002)); // ERR-INVALID-AMOUNT
    });

    it("should track multiple deposits correctly", () => {
      // First deposit
      simnet.callPublicFn(
        treasuryRouterContract,
        "deposit-stx",
        [Cl.uint(campaignId), Cl.uint(500000)],
        deployer
      );

      // Second deposit
      simnet.callPublicFn(
        treasuryRouterContract,
        "deposit-stx",
        [Cl.uint(campaignId), Cl.uint(300000)],
        wallet1
      );

      // Check total balance
      const balance = simnet.callReadOnlyFn(
        treasuryRouterContract,
        "get-campaign-balance",
        [Cl.uint(campaignId)],
        deployer
      );

      const balanceData = Cl.unwrap(balance.result);
      expect(Cl.unwrap(balanceData, "stx-balance")).toBeUint(800000);
    });
  });

  describe("Fee Configuration", () => {
    it("should allow admin to update fee configuration", () => {
      const newFeeBps = 150; // 1.5%
      const newFeeRecipient = wallet1;

      const response = simnet.callPublicFn(
        treasuryRouterContract,
        "update-fee-config",
        [Cl.uint(newFeeBps), Cl.principal(newFeeRecipient)],
        deployer
      );

      expect(response.result).toBeOk(Cl.bool(true));

      // Verify fee config updated
      const feeConfig = simnet.callReadOnlyFn(
        treasuryRouterContract,
        "get-fee-config",
        [],
        deployer
      );

      const configData = Cl.unwrap(feeConfig.result);
      expect(Cl.unwrap(configData, "fee-bps")).toBeUint(newFeeBps);
      expect(Cl.unwrap(configData, "fee-recipient")).toBePrincipal(newFeeRecipient);
    });

    it("should fail when non-admin tries to update fee config", () => {
      const response = simnet.callPublicFn(
        treasuryRouterContract,
        "update-fee-config",
        [Cl.uint(200), Cl.principal(wallet2)],
        wallet1 // Not admin
      );

      expect(response.result).toBeErr(Cl.uint(3000)); // ERR-NOT-AUTHORIZED
    });

    it("should fail with excessive fee rate", () => {
      const response = simnet.callPublicFn(
        treasuryRouterContract,
        "update-fee-config",
        [Cl.uint(1500), Cl.principal(wallet1)], // 15% > 10% max
        deployer
      );

      expect(response.result).toBeErr(Cl.uint(3002)); // ERR-INVALID-AMOUNT
    });

    it("should calculate fees correctly", () => {
      // Set 2% fee
      simnet.callPublicFn(
        treasuryRouterContract,
        "update-fee-config",
        [Cl.uint(200), Cl.principal(wallet1)],
        deployer
      );

      const amounts = simnet.callReadOnlyFn(
        treasuryRouterContract,
        "calculate-redemption-amounts",
        [Cl.uint(100000)],
        deployer
      );

      const amountsData = Cl.unwrap(amounts.result);
      expect(Cl.unwrap(amountsData, "gross-amount")).toBeUint(100000);
      expect(Cl.unwrap(amountsData, "fee-amount")).toBeUint(2000); // 2% of 100k
      expect(Cl.unwrap(amountsData, "net-amount")).toBeUint(98000); // 100k - 2k
    });
  });

  describe("Voucher Redemption", () => {
    let voucherId: number;

    beforeEach(() => {
      // Fund the campaign
      simnet.callPublicFn(
        treasuryRouterContract,
        "deposit-stx",
        [Cl.uint(campaignId), Cl.uint(1000000)],
        deployer
      );

      // Advance blocks to activate campaign
      simnet.mineEmptyBlocks(15);

      // Mint a voucher
      const expiry = simnet.blockHeight + 200;
      const voucherResponse = simnet.callPublicFn(
        voucherNftContract,
        "mint-voucher",
        [
          Cl.principal(wallet1),
          Cl.uint(campaignId),
          Cl.uint(50000),
          Cl.uint(expiry),
          Cl.stringAscii("redemption-test"),
        ],
        deployer
      );

      voucherId = 1;
      expect(voucherResponse.result).toBeOk(Cl.uint(voucherId));

      // Transfer voucher to merchant (wallet2)
      simnet.callPublicFn(
        voucherNftContract,
        "transfer",
        [Cl.uint(voucherId), Cl.principal(wallet1), Cl.principal(wallet2)],
        wallet1
      );
    });

    it("should successfully redeem voucher for STX", () => {
      const response = simnet.callPublicFn(
        treasuryRouterContract,
        "redeem-voucher-stx",
        [Cl.uint(voucherId), Cl.uint(50000)],
        wallet2 // Merchant
      );

      expect(response.result).toBeOk();
      
      // Check redemption details
      const result = Cl.unwrap(response.result);
      expect(Cl.unwrap(result, "redeemed-amount")).toBeUint(50000);

      // Verify voucher is spent
      const isSpent = simnet.callReadOnlyFn(
        voucherNftContract,
        "is-spent",
        [Cl.uint(voucherId)],
        deployer
      );
      expect(isSpent.result).toBeBool(true);

      // Check merchant earnings
      const earnings = simnet.callReadOnlyFn(
        treasuryRouterContract,
        "get-merchant-earnings",
        [Cl.uint(campaignId), Cl.principal(wallet2)],
        deployer
      );

      expect(earnings.result).toBeSome();
      const earningsData = Cl.unwrap(earnings.result);
      expect(Cl.unwrap(earningsData, "stx-earned")).toBeGreater(Cl.uint(0));
    });

    it("should handle partial redemption correctly", () => {
      const partialAmount = 25000;

      const response = simnet.callPublicFn(
        treasuryRouterContract,
        "redeem-voucher-stx",
        [Cl.uint(voucherId), Cl.uint(partialAmount)],
        wallet2
      );

      expect(response.result).toBeOk();

      // Verify voucher is not fully spent
      const isSpent = simnet.callReadOnlyFn(
        voucherNftContract,
        "is-spent",
        [Cl.uint(voucherId)],
        deployer
      );
      expect(isSpent.result).toBeBool(false);

      // Check remaining value
      const remainingValue = simnet.callReadOnlyFn(
        voucherNftContract,
        "get-remaining-value",
        [Cl.uint(voucherId)],
        deployer
      );
      expect(remainingValue.result).toBeUint(25000);
    });

    it("should fail to redeem with insufficient campaign balance", () => {
      // Try to redeem more than campaign balance
      const response = simnet.callPublicFn(
        treasuryRouterContract,
        "redeem-voucher-stx",
        [Cl.uint(voucherId), Cl.uint(2000000)], // More than 1M deposited
        wallet2
      );

      expect(response.result).toBeErr(Cl.uint(3002)); // ERR-INVALID-AMOUNT (exceeds voucher value)
    });

    it("should fail when non-owner tries to redeem", () => {
      const response = simnet.callPublicFn(
        treasuryRouterContract,
        "redeem-voucher-stx",
        [Cl.uint(voucherId), Cl.uint(25000)],
        wallet3 // Not the voucher owner
      );

      expect(response.result).toBeErr(Cl.uint(3008)); // ERR-INVALID-MERCHANT
    });

    it("should fail to redeem zero amount", () => {
      const response = simnet.callPublicFn(
        treasuryRouterContract,
        "redeem-voucher-stx",
        [Cl.uint(voucherId), Cl.uint(0)],
        wallet2
      );

      expect(response.result).toBeErr(Cl.uint(3002)); // ERR-INVALID-AMOUNT
    });

    it("should apply fees correctly during redemption", () => {
      // Set 5% fee
      simnet.callPublicFn(
        treasuryRouterContract,
        "update-fee-config",
        [Cl.uint(500), Cl.principal(wallet4)], // 5% fee to wallet4
        deployer
      );

      const response = simnet.callPublicFn(
        treasuryRouterContract,
        "redeem-voucher-stx",
        [Cl.uint(voucherId), Cl.uint(50000)],
        wallet2
      );

      expect(response.result).toBeOk();
      
      const result = Cl.unwrap(response.result);
      expect(Cl.unwrap(result, "fee-paid")).toBeUint(2500); // 5% of 50k
      expect(Cl.unwrap(result, "net-received")).toBeUint(47500); // 50k - 2.5k
    });
  });

  describe("Dispute Management", () => {
    let disputeId: number;

    beforeEach(() => {
      // Create initial dispute
      const response = simnet.callPublicFn(
        treasuryRouterContract,
        "create-dispute",
        [
          Cl.uint(campaignId),
          Cl.uint(1), // Voucher ID
          Cl.uint(25000),
          Cl.stringUtf8("Service not provided as agreed"),
        ],
        wallet2 // Merchant creating dispute
      );

      disputeId = 1;
      expect(response.result).toBeOk(Cl.uint(disputeId));
    });

    it("should create dispute successfully", () => {
      const dispute = simnet.callReadOnlyFn(
        treasuryRouterContract,
        "get-dispute",
        [Cl.uint(disputeId)],
        deployer
      );

      expect(dispute.result).toBeSome();
      const disputeData = Cl.unwrap(dispute.result);
      
      expect(Cl.unwrap(disputeData, "campaign-id")).toBeUint(campaignId);
      expect(Cl.unwrap(disputeData, "voucher-id")).toBeUint(1);
      expect(Cl.unwrap(disputeData, "merchant")).toBePrincipal(wallet2);
      expect(Cl.unwrap(disputeData, "amount")).toBeUint(25000);
      expect(Cl.unwrap(disputeData, "status")).toBeAscii("open");
    });

    it("should allow admin to resolve dispute", () => {
      const response = simnet.callPublicFn(
        treasuryRouterContract,
        "resolve-dispute",
        [
          Cl.uint(disputeId),
          Cl.stringAscii("resolved"),
          Cl.stringUtf8("Merchant provided proof of service delivery"),
        ],
        deployer // Admin
      );

      expect(response.result).toBeOk(Cl.bool(true));

      // Check dispute status updated
      const dispute = simnet.callReadOnlyFn(
        treasuryRouterContract,
        "get-dispute",
        [Cl.uint(disputeId)],
        deployer
      );

      const disputeData = Cl.unwrap(dispute.result);
      expect(Cl.unwrap(disputeData, "status")).toBeAscii("resolved");
      expect(Cl.unwrap(disputeData, "resolved-at")).toBeSome();
    });

    it("should allow admin to reject dispute", () => {
      const response = simnet.callPublicFn(
        treasuryRouterContract,
        "resolve-dispute",
        [
          Cl.uint(disputeId),
          Cl.stringAscii("rejected"),
          Cl.stringUtf8("Insufficient evidence provided"),
        ],
        deployer
      );

      expect(response.result).toBeOk(Cl.bool(true));

      const dispute = simnet.callReadOnlyFn(
        treasuryRouterContract,
        "get-dispute",
        [Cl.uint(disputeId)],
        deployer
      );

      const disputeData = Cl.unwrap(dispute.result);
      expect(Cl.unwrap(disputeData, "status")).toBeAscii("rejected");
    });

    it("should fail when non-admin tries to resolve dispute", () => {
      const response = simnet.callPublicFn(
        treasuryRouterContract,
        "resolve-dispute",
        [
          Cl.uint(disputeId),
          Cl.stringAscii("resolved"),
          Cl.stringUtf8("Unauthorized resolution"),
        ],
        wallet1 // Not admin
      );

      expect(response.result).toBeErr(Cl.uint(3000)); // ERR-NOT-AUTHORIZED
    });

    it("should fail to resolve non-existent dispute", () => {
      const response = simnet.callPublicFn(
        treasuryRouterContract,
        "resolve-dispute",
        [
          Cl.uint(999), // Non-existent dispute
          Cl.stringAscii("resolved"),
          Cl.stringUtf8("Test resolution"),
        ],
        deployer
      );

      expect(response.result).toBeErr(Cl.uint(3005)); // ERR-DISPUTE-NOT-FOUND
    });

    it("should fail to resolve already resolved dispute", () => {
      // First resolution
      simnet.callPublicFn(
        treasuryRouterContract,
        "resolve-dispute",
        [
          Cl.uint(disputeId),
          Cl.stringAscii("resolved"),
          Cl.stringUtf8("Initial resolution"),
        ],
        deployer
      );

      // Second resolution attempt
      const response = simnet.callPublicFn(
        treasuryRouterContract,
        "resolve-dispute",
        [
          Cl.uint(disputeId),
          Cl.stringAscii("rejected"),
          Cl.stringUtf8("Trying to change resolution"),
        ],
        deployer
      );

      expect(response.result).toBeErr(Cl.uint(3005)); // ERR-DISPUTE-NOT-FOUND (no longer open)
    });
  });

  describe("Campaign Fund Withdrawal", () => {
    beforeEach(() => {
      // Fund the campaign
      simnet.callPublicFn(
        treasuryRouterContract,
        "deposit-stx",
        [Cl.uint(campaignId), Cl.uint(1000000)],
        deployer
      );
    });

    it("should allow withdrawal of STX funds", () => {
      const withdrawAmount = 500000;

      const response = simnet.callPublicFn(
        treasuryRouterContract,
        "withdraw-campaign-funds",
        [
          Cl.uint(campaignId),
          Cl.uint(withdrawAmount),
          Cl.stringAscii("STX"),
        ],
        deployer
      );

      expect(response.result).toBeOk(Cl.bool(true));

      // Check updated balance
      const balance = simnet.callReadOnlyFn(
        treasuryRouterContract,
        "get-campaign-balance",
        [Cl.uint(campaignId)],
        deployer
      );

      const balanceData = Cl.unwrap(balance.result);
      expect(Cl.unwrap(balanceData, "stx-balance")).toBeUint(500000);
    });

    it("should fail to withdraw more than available balance", () => {
      const response = simnet.callPublicFn(
        treasuryRouterContract,
        "withdraw-campaign-funds",
        [
          Cl.uint(campaignId),
          Cl.uint(2000000), // More than 1M deposited
          Cl.stringAscii("STX"),
        ],
        deployer
      );

      expect(response.result).toBeErr(Cl.uint(3001)); // ERR-INSUFFICIENT-BALANCE
    });

    it("should fail to withdraw zero amount", () => {
      const response = simnet.callPublicFn(
        treasuryRouterContract,
        "withdraw-campaign-funds",
        [
          Cl.uint(campaignId),
          Cl.uint(0),
          Cl.stringAscii("STX"),
        ],
        deployer
      );

      expect(response.result).toBeErr(Cl.uint(3002)); // ERR-INVALID-AMOUNT
    });

    it("should handle token withdrawal", () => {
      const response = simnet.callPublicFn(
        treasuryRouterContract,
        "withdraw-campaign-funds",
        [
          Cl.uint(campaignId),
          Cl.uint(100000),
          Cl.stringAscii("TOKEN"),
        ],
        deployer
      );

      // Should succeed even with zero token balance (just updates accounting)
      expect(response.result).toBeOk(Cl.bool(true));
    });
  });

  describe("Administrative Functions", () => {
    it("should allow admin to pause treasury", () => {
      const response = simnet.callPublicFn(
        treasuryRouterContract,
        "pause-treasury",
        [],
        deployer
      );

      expect(response.result).toBeOk(Cl.bool(true));
    });

    it("should fail when non-admin tries to pause treasury", () => {
      const response = simnet.callPublicFn(
        treasuryRouterContract,
        "pause-treasury",
        [],
        wallet1
      );

      expect(response.result).toBeErr(Cl.uint(3000)); // ERR-NOT-AUTHORIZED
    });

    it("should allow admin to transfer admin role", () => {
      const response = simnet.callPublicFn(
        treasuryRouterContract,
        "transfer-admin",
        [Cl.principal(wallet1)],
        deployer
      );

      expect(response.result).toBeOk(Cl.bool(true));

      // Verify new admin can pause treasury
      const pauseResponse = simnet.callPublicFn(
        treasuryRouterContract,
        "pause-treasury",
        [],
        wallet1 // New admin
      );

      expect(pauseResponse.result).toBeOk(Cl.bool(true));
    });

    it("should fail when non-admin tries to transfer admin role", () => {
      const response = simnet.callPublicFn(
        treasuryRouterContract,
        "transfer-admin",
        [Cl.principal(wallet2)],
        wallet1 // Not current admin
      );

      expect(response.result).toBeErr(Cl.uint(3000)); // ERR-NOT-AUTHORIZED
    });
  });

  describe("Statistics and Analytics", () => {
    beforeEach(() => {
      // Setup test data
      simnet.callPublicFn(
        treasuryRouterContract,
        "deposit-stx",
        [Cl.uint(campaignId), Cl.uint(1000000)],
        deployer
      );
    });

    it("should return campaign statistics", () => {
      const stats = simnet.callReadOnlyFn(
        treasuryRouterContract,
        "get-campaign-statistics",
        [Cl.uint(campaignId)],
        deployer
      );

      expect(stats.result).toBeSome();
      const statsData = Cl.unwrap(stats.result);
      
      expect(Cl.unwrap(statsData, "stx-balance")).toBeUint(1000000);
      expect(Cl.unwrap(statsData, "available-stx")).toBeUint(1000000);
      expect(Cl.unwrap(statsData, "token-balance")).toBeUint(0);
      expect(Cl.unwrap(statsData, "available-tokens")).toBeUint(0);
    });

    it("should return specific merchant earnings", () => {
      const earnings = simnet.callReadOnlyFn(
        treasuryRouterContract,
        "get-specific-merchant-earnings",
        [Cl.uint(campaignId), Cl.principal(wallet2)],
        deployer
      );

      // Should return none for merchant with no earnings
      expect(earnings.result).toBeNone();
    });

    it("should handle non-existent campaign statistics", () => {
      const stats = simnet.callReadOnlyFn(
        treasuryRouterContract,
        "get-campaign-statistics",
        [Cl.uint(999)], // Non-existent campaign
        deployer
      );

      expect(stats.result).toBeNone();
    });
  });

  describe("Transaction Logging", () => {
    it("should log transactions during operations", () => {
      // Deposit should create a log entry
      simnet.callPublicFn(
        treasuryRouterContract,
        "deposit-stx",
        [Cl.uint(campaignId), Cl.uint(500000)],
        deployer
      );

      // Create dispute should create a log entry
      simnet.callPublicFn(
        treasuryRouterContract,
        "create-dispute",
        [
          Cl.uint(campaignId),
          Cl.uint(1),
          Cl.uint(25000),
          Cl.stringUtf8("Test dispute"),
        ],
        wallet1
      );

      // Check transaction log entries exist
      const log1 = simnet.callReadOnlyFn(
        treasuryRouterContract,
        "get-transaction-log",
        [Cl.uint(1)],
        deployer
      );

      const log2 = simnet.callReadOnlyFn(
        treasuryRouterContract,
        "get-transaction-log",
        [Cl.uint(2)],
        deployer
      );

      expect(log1.result).toBeSome();
      expect(log2.result).toBeSome();

      const log1Data = Cl.unwrap(log1.result);
      expect(Cl.unwrap(log1Data, "tx-type")).toBeAscii("deposit");
      expect(Cl.unwrap(log1Data, "amount")).toBeUint(500000);
    });

    it("should handle non-existent transaction log entries", () => {
      const log = simnet.callReadOnlyFn(
        treasuryRouterContract,
        "get-transaction-log",
        [Cl.uint(999)],
        deployer
      );

      expect(log.result).toBeNone();
    });
  });

  describe("Edge Cases and Error Handling", () => {
    it("should handle operations with non-existent campaigns", () => {
      const response = simnet.callPublicFn(
        treasuryRouterContract,
        "deposit-stx",
        [Cl.uint(999), Cl.uint(100000)], // Non-existent campaign
        deployer
      );

      // Should still succeed (creates new balance entry)
      expect(response.result).toBeOk(Cl.bool(true));
    });

    it("should handle zero balance scenarios", () => {
      const balance = simnet.callReadOnlyFn(
        treasuryRouterContract,
        "get-campaign-balance",
        [Cl.uint(campaignId)],
        deployer
      );

      // Should return none for unfunded campaign
      expect(balance.result).toBeNone();
    });

    it("should handle large amounts correctly", () => {
      const largeAmount = 999999999999; // Large number

      const response = simnet.callPublicFn(
        treasuryRouterContract,
        "deposit-stx",
        [Cl.uint(campaignId), Cl.uint(largeAmount)],
        deployer
      );

      expect(response.result).toBeOk(Cl.bool(true));

      const balance = simnet.callReadOnlyFn(
        treasuryRouterContract,
        "get-campaign-balance",
        [Cl.uint(campaignId)],
        deployer
      );

      const balanceData = Cl.unwrap(balance.result);
      expect(Cl.unwrap(balanceData, "stx-balance")).toBeUint(largeAmount);
    });
  });

  describe("Integration with Other Contracts", () => {
    it("should properly integrate with voucher NFT contract", () => {
      // Fund campaign
      simnet.callPublicFn(
        treasuryRouterContract,
        "deposit-stx",
        [Cl.uint(campaignId), Cl.uint(1000000)],
        deployer
      );

      // Advance blocks to activate campaign
      simnet.mineEmptyBlocks(15);

      // Mint voucher
      const expiry = simnet.blockHeight + 200;
      simnet.callPublicFn(
        voucherNftContract,
        "mint-voucher",
        [
          Cl.principal(wallet1),
          Cl.uint(campaignId),
          Cl.uint(75000),
          Cl.uint(expiry),
          Cl.stringAscii("integration-test"),
        ],
        deployer
      );

      // Transfer to merchant
      simnet.callPublicFn(
        voucherNftContract,
        "transfer",
        [Cl.uint(1), Cl.principal(wallet1), Cl.principal(wallet2)],
        wallet1
      );

      // Redeem through treasury
      const redeemResponse = simnet.callPublicFn(
        treasuryRouterContract,
        "redeem-voucher-stx",
        [Cl.uint(1), Cl.uint(75000)],
        wallet2
      );

      expect(redeemResponse.result).toBeOk();

      // Verify voucher state changed
      const isSpent = simnet.callReadOnlyFn(
        voucherNftContract,
        "is-spent",
        [Cl.uint(1)],
        deployer
      );

      expect(isSpent.result).toBeBool(true);
    });
  });
});