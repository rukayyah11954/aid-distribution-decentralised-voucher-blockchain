import { describe, expect, it, beforeEach } from "vitest";
import { Cl } from "@stacks/transactions";

// Test accounts
const accounts = simnet.getAccounts();
const deployer = accounts.get("deployer")!;
const wallet1 = accounts.get("wallet_1")!;
const wallet2 = accounts.get("wallet_2")!;
const wallet3 = accounts.get("wallet_3")!;
const wallet4 = accounts.get("wallet_4")!;

// Test constants
const contractName = "campaign-registry";
const sampleMerkleRoot = "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef";
const sampleProof = [
  "0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890",
  "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef"
];

describe("Campaign Registry Contract", () => {
  beforeEach(() => {
    // Reset blockchain state before each test
  });

  describe("Campaign Creation", () => {
    it("should create a valid campaign successfully", () => {
      const startBlock = simnet.blockHeight + 10;
      const endBlock = startBlock + 100;
      const redemptionEndBlock = endBlock + 50;

      const response = simnet.callPublicFn(
        contractName,
        "create-campaign",
        [
          Cl.stringAscii("Test Campaign"),
          Cl.stringUtf8("A test campaign for aid distribution"),
          Cl.uint(1000000), // 1M budget
          Cl.bufferFromHex(sampleMerkleRoot.slice(2)),
          Cl.uint(startBlock),
          Cl.uint(endBlock),
          Cl.uint(redemptionEndBlock),
          Cl.uint(10000), // 10K per beneficiary cap
        ],
        deployer
      );

      expect(response.result).toBeOk(Cl.uint(1));
      
      // Verify campaign was created
      const campaign = simnet.callReadOnlyFn(
        contractName,
        "get-campaign",
        [Cl.uint(1)],
        deployer
      );

      expect(campaign.result).toBeSome();
      const campaignData = Cl.unwrap(campaign.result);
      expect(Cl.unwrap(campaignData, "admin")).toBePrincipal(deployer);
      expect(Cl.unwrap(campaignData, "budget")).toBeUint(1000000);
      expect(Cl.unwrap(campaignData, "spent")).toBeUint(0);
    });

    it("should fail to create campaign with invalid timeframe", () => {
      const startBlock = simnet.blockHeight + 10;
      const endBlock = startBlock - 5; // Invalid: end before start

      const response = simnet.callPublicFn(
        contractName,
        "create-campaign",
        [
          Cl.stringAscii("Invalid Campaign"),
          Cl.stringUtf8("Invalid timeframe"),
          Cl.uint(1000000),
          Cl.bufferFromHex(sampleMerkleRoot.slice(2)),
          Cl.uint(startBlock),
          Cl.uint(endBlock),
          Cl.uint(endBlock + 50),
          Cl.uint(10000),
        ],
        deployer
      );

      expect(response.result).toBeErr(Cl.uint(1009)); // ERR-INVALID-TIMEFRAME
    });

    it("should fail to create campaign with zero budget", () => {
      const startBlock = simnet.blockHeight + 10;
      const endBlock = startBlock + 100;

      const response = simnet.callPublicFn(
        contractName,
        "create-campaign",
        [
          Cl.stringAscii("Zero Budget"),
          Cl.stringUtf8("Campaign with zero budget"),
          Cl.uint(0), // Invalid: zero budget
          Cl.bufferFromHex(sampleMerkleRoot.slice(2)),
          Cl.uint(startBlock),
          Cl.uint(endBlock),
          Cl.uint(endBlock + 50),
          Cl.uint(10000),
        ],
        deployer
      );

      expect(response.result).toBeErr(Cl.uint(1011)); // ERR-INVALID-AMOUNT
    });

    it("should fail when system is paused", () => {
      // Pause the system
      simnet.callPublicFn(contractName, "pause-system", [], deployer);

      const startBlock = simnet.blockHeight + 10;
      const endBlock = startBlock + 100;

      const response = simnet.callPublicFn(
        contractName,
        "create-campaign",
        [
          Cl.stringAscii("Paused Test"),
          Cl.stringUtf8("Campaign during pause"),
          Cl.uint(1000000),
          Cl.bufferFromHex(sampleMerkleRoot.slice(2)),
          Cl.uint(startBlock),
          Cl.uint(endBlock),
          Cl.uint(endBlock + 50),
          Cl.uint(10000),
        ],
        deployer
      );

      expect(response.result).toBeErr(Cl.uint(1007)); // ERR-SYSTEM-PAUSED
    });
  });

  describe("Role Management", () => {
    let campaignId: number;

    beforeEach(() => {
      // Create a test campaign
      const startBlock = simnet.blockHeight + 10;
      const endBlock = startBlock + 100;
      const redemptionEndBlock = endBlock + 50;

      const response = simnet.callPublicFn(
        contractName,
        "create-campaign",
        [
          Cl.stringAscii("Role Test Campaign"),
          Cl.stringUtf8("Testing role management"),
          Cl.uint(1000000),
          Cl.bufferFromHex(sampleMerkleRoot.slice(2)),
          Cl.uint(startBlock),
          Cl.uint(endBlock),
          Cl.uint(redemptionEndBlock),
          Cl.uint(10000),
        ],
        deployer
      );

      campaignId = 1;
      expect(response.result).toBeOk(Cl.uint(campaignId));
    });

    it("should allow campaign admin to add roles", () => {
      const response = simnet.callPublicFn(
        contractName,
        "add-role",
        [
          Cl.uint(campaignId),
          Cl.principal(wallet1),
          Cl.bool(true),  // is-issuer
          Cl.bool(false), // is-merchant
          Cl.bool(false), // is-auditor
          Cl.bool(false), // is-oracle
        ],
        deployer
      );

      expect(response.result).toBeOk(Cl.bool(true));

      // Verify role was assigned
      const hasIssuerRole = simnet.callReadOnlyFn(
        contractName,
        "has-issuer-role",
        [Cl.uint(campaignId), Cl.principal(wallet1)],
        deployer
      );

      expect(hasIssuerRole.result).toBeBool(true);
    });

    it("should fail when non-admin tries to add roles", () => {
      const response = simnet.callPublicFn(
        contractName,
        "add-role",
        [
          Cl.uint(campaignId),
          Cl.principal(wallet2),
          Cl.bool(true),
          Cl.bool(false),
          Cl.bool(false),
          Cl.bool(false),
        ],
        wallet1 // Not the admin
      );

      expect(response.result).toBeErr(Cl.uint(1001)); // ERR-NOT-AUTHORIZED
    });

    it("should allow auditor to add roles", () => {
      // First, admin grants auditor role to wallet1
      simnet.callPublicFn(
        contractName,
        "add-role",
        [
          Cl.uint(campaignId),
          Cl.principal(wallet1),
          Cl.bool(false), // is-issuer
          Cl.bool(false), // is-merchant
          Cl.bool(true),  // is-auditor
          Cl.bool(false), // is-oracle
        ],
        deployer
      );

      // Now wallet1 (auditor) should be able to add roles
      const response = simnet.callPublicFn(
        contractName,
        "add-role",
        [
          Cl.uint(campaignId),
          Cl.principal(wallet2),
          Cl.bool(true), // is-issuer
          Cl.bool(false),
          Cl.bool(false),
          Cl.bool(false),
        ],
        wallet1
      );

      expect(response.result).toBeOk(Cl.bool(true));
    });
  });

  describe("Beneficiary Verification", () => {
    let campaignId: number;

    beforeEach(() => {
      // Create a test campaign that's currently active
      const startBlock = simnet.blockHeight + 1;
      const endBlock = startBlock + 100;
      const redemptionEndBlock = endBlock + 50;

      const response = simnet.callPublicFn(
        contractName,
        "create-campaign",
        [
          Cl.stringAscii("Beneficiary Test"),
          Cl.stringUtf8("Testing beneficiary verification"),
          Cl.uint(1000000),
          Cl.bufferFromHex(sampleMerkleRoot.slice(2)),
          Cl.uint(startBlock),
          Cl.uint(endBlock),
          Cl.uint(redemptionEndBlock),
          Cl.uint(10000),
        ],
        deployer
      );

      campaignId = 1;

      // Mine blocks to make campaign active
      simnet.mineEmptyBlocks(2);
    });

    it("should verify beneficiary with valid proof", () => {
      const proof = sampleProof.map(p => Cl.bufferFromHex(p.slice(2)));

      const response = simnet.callPublicFn(
        contractName,
        "verify-beneficiary",
        [
          Cl.uint(campaignId),
          Cl.principal(wallet1),
          Cl.list(proof),
        ],
        deployer
      );

      expect(response.result).toBeOk(Cl.bool(true));
    });

    it("should fail for inactive campaign", () => {
      // Create a future campaign
      const futureStartBlock = simnet.blockHeight + 100;
      const futureEndBlock = futureStartBlock + 100;

      const futureResponse = simnet.callPublicFn(
        contractName,
        "create-campaign",
        [
          Cl.stringAscii("Future Campaign"),
          Cl.stringUtf8("Campaign in the future"),
          Cl.uint(1000000),
          Cl.bufferFromHex(sampleMerkleRoot.slice(2)),
          Cl.uint(futureStartBlock),
          Cl.uint(futureEndBlock),
          Cl.uint(futureEndBlock + 50),
          Cl.uint(10000),
        ],
        deployer
      );

      const futureCampaignId = 2;
      const proof = sampleProof.map(p => Cl.bufferFromHex(p.slice(2)));

      const response = simnet.callPublicFn(
        contractName,
        "verify-beneficiary",
        [
          Cl.uint(futureCampaignId),
          Cl.principal(wallet1),
          Cl.list(proof),
        ],
        deployer
      );

      expect(response.result).toBeErr(Cl.uint(1003)); // ERR-CAMPAIGN-CLOSED
    });

    it("should fail for paused campaign", () => {
      // Pause the campaign
      simnet.callPublicFn(
        contractName,
        "pause-campaign",
        [Cl.uint(campaignId)],
        deployer
      );

      const proof = sampleProof.map(p => Cl.bufferFromHex(p.slice(2)));

      const response = simnet.callPublicFn(
        contractName,
        "verify-beneficiary",
        [
          Cl.uint(campaignId),
          Cl.principal(wallet1),
          Cl.list(proof),
        ],
        deployer
      );

      expect(response.result).toBeErr(Cl.uint(1008)); // ERR-CAMPAIGN-PAUSED
    });
  });

  describe("Campaign Lifecycle", () => {
    let campaignId: number;

    beforeEach(() => {
      const startBlock = simnet.blockHeight + 1;
      const endBlock = startBlock + 100;

      const response = simnet.callPublicFn(
        contractName,
        "create-campaign",
        [
          Cl.stringAscii("Lifecycle Test"),
          Cl.stringUtf8("Testing campaign lifecycle"),
          Cl.uint(1000000),
          Cl.bufferFromHex(sampleMerkleRoot.slice(2)),
          Cl.uint(startBlock),
          Cl.uint(endBlock),
          Cl.uint(endBlock + 50),
          Cl.uint(10000),
        ],
        deployer
      );

      campaignId = 1;
    });

    it("should allow campaign admin to pause campaign", () => {
      const response = simnet.callPublicFn(
        contractName,
        "pause-campaign",
        [Cl.uint(campaignId)],
        deployer
      );

      expect(response.result).toBeOk(Cl.bool(true));

      // Verify campaign is paused
      const campaign = simnet.callReadOnlyFn(
        contractName,
        "get-campaign",
        [Cl.uint(campaignId)],
        deployer
      );

      const campaignData = Cl.unwrap(campaign.result);
      expect(Cl.unwrap(campaignData, "paused")).toBeBool(true);
    });

    it("should allow campaign admin to unpause campaign", () => {
      // First pause
      simnet.callPublicFn(
        contractName,
        "pause-campaign",
        [Cl.uint(campaignId)],
        deployer
      );

      // Then unpause
      const response = simnet.callPublicFn(
        contractName,
        "unpause-campaign",
        [Cl.uint(campaignId)],
        deployer
      );

      expect(response.result).toBeOk(Cl.bool(true));

      // Verify campaign is unpaused
      const campaign = simnet.callReadOnlyFn(
        contractName,
        "get-campaign",
        [Cl.uint(campaignId)],
        deployer
      );

      const campaignData = Cl.unwrap(campaign.result);
      expect(Cl.unwrap(campaignData, "paused")).toBeBool(false);
    });

    it("should fail when non-admin tries to pause campaign", () => {
      const response = simnet.callPublicFn(
        contractName,
        "pause-campaign",
        [Cl.uint(campaignId)],
        wallet1 // Not the admin
      );

      expect(response.result).toBeErr(Cl.uint(1001)); // ERR-NOT-AUTHORIZED
    });
  });

  describe("System Pause Functions", () => {
    it("should allow contract admin to pause system", () => {
      const response = simnet.callPublicFn(
        contractName,
        "pause-system",
        [],
        deployer
      );

      expect(response.result).toBeOk(Cl.bool(true));

      // Verify system is paused
      const isPaused = simnet.callReadOnlyFn(
        contractName,
        "is-system-paused",
        [],
        deployer
      );

      expect(isPaused.result).toBeBool(true);
    });

    it("should allow contract admin to unpause system", () => {
      // First pause
      simnet.callPublicFn(contractName, "pause-system", [], deployer);

      // Then unpause
      const response = simnet.callPublicFn(
        contractName,
        "unpause-system",
        [],
        deployer
      );

      expect(response.result).toBeOk(Cl.bool(true));

      // Verify system is unpaused
      const isPaused = simnet.callReadOnlyFn(
        contractName,
        "is-system-paused",
        [],
        deployer
      );

      expect(isPaused.result).toBeBool(false);
    });

    it("should fail when non-admin tries to pause system", () => {
      const response = simnet.callPublicFn(
        contractName,
        "pause-system",
        [],
        wallet1
      );

      expect(response.result).toBeErr(Cl.uint(1001)); // ERR-NOT-AUTHORIZED
    });
  });

  describe("Voucher Issuance Tracking", () => {
    let campaignId: number;

    beforeEach(() => {
      const startBlock = simnet.blockHeight + 1;
      const endBlock = startBlock + 100;

      const response = simnet.callPublicFn(
        contractName,
        "create-campaign",
        [
          Cl.stringAscii("Issuance Test"),
          Cl.stringUtf8("Testing voucher issuance tracking"),
          Cl.uint(100000), // Smaller budget for testing
          Cl.bufferFromHex(sampleMerkleRoot.slice(2)),
          Cl.uint(startBlock),
          Cl.uint(endBlock),
          Cl.uint(endBlock + 50),
          Cl.uint(5000), // Smaller cap for testing
        ],
        deployer
      );

      campaignId = 1;
    });

    it("should track voucher issuance correctly", () => {
      const response = simnet.callPublicFn(
        contractName,
        "record-voucher-issuance",
        [
          Cl.uint(campaignId),
          Cl.principal(wallet1),
          Cl.uint(1000),
        ],
        deployer
      );

      expect(response.result).toBeOk(Cl.bool(true));

      // Check campaign spent amount
      const campaign = simnet.callReadOnlyFn(
        contractName,
        "get-campaign",
        [Cl.uint(campaignId)],
        deployer
      );

      const campaignData = Cl.unwrap(campaign.result);
      expect(Cl.unwrap(campaignData, "spent")).toBeUint(1000);

      // Check beneficiary usage
      const usage = simnet.callReadOnlyFn(
        contractName,
        "get-beneficiary-usage",
        [Cl.uint(campaignId), Cl.principal(wallet1)],
        deployer
      );

      expect(usage.result).toBeUint(1000);
    });

    it("should fail when exceeding campaign budget", () => {
      const response = simnet.callPublicFn(
        contractName,
        "record-voucher-issuance",
        [
          Cl.uint(campaignId),
          Cl.principal(wallet1),
          Cl.uint(150000), // Exceeds 100K budget
        ],
        deployer
      );

      expect(response.result).toBeErr(Cl.uint(1006)); // ERR-CAMPAIGN-BUDGET-EXCEEDED
    });

    it("should fail when exceeding beneficiary cap", () => {
      const response = simnet.callPublicFn(
        contractName,
        "record-voucher-issuance",
        [
          Cl.uint(campaignId),
          Cl.principal(wallet1),
          Cl.uint(6000), // Exceeds 5K beneficiary cap
        ],
        deployer
      );

      expect(response.result).toBeErr(Cl.uint(1005)); // ERR-BENEFICIARY-CAP-EXCEEDED
    });
  });

  describe("Read-Only Functions", () => {
    let campaignId: number;

    beforeEach(() => {
      const startBlock = simnet.blockHeight + 10;
      const endBlock = startBlock + 100;

      const response = simnet.callPublicFn(
        contractName,
        "create-campaign",
        [
          Cl.stringAscii("Read Test"),
          Cl.stringUtf8("Testing read functions"),
          Cl.uint(1000000),
          Cl.bufferFromHex(sampleMerkleRoot.slice(2)),
          Cl.uint(startBlock),
          Cl.uint(endBlock),
          Cl.uint(endBlock + 50),
          Cl.uint(10000),
        ],
        deployer
      );

      campaignId = 1;

      // Add some roles
      simnet.callPublicFn(
        contractName,
        "add-role",
        [
          Cl.uint(campaignId),
          Cl.principal(wallet1),
          Cl.bool(true),  // is-issuer
          Cl.bool(true),  // is-merchant
          Cl.bool(false), // is-auditor
          Cl.bool(true),  // is-oracle
        ],
        deployer
      );
    });

    it("should return correct role information", () => {
      const issuerCheck = simnet.callReadOnlyFn(
        contractName,
        "has-issuer-role",
        [Cl.uint(campaignId), Cl.principal(wallet1)],
        deployer
      );

      const merchantCheck = simnet.callReadOnlyFn(
        contractName,
        "has-merchant-role",
        [Cl.uint(campaignId), Cl.principal(wallet1)],
        deployer
      );

      const auditorCheck = simnet.callReadOnlyFn(
        contractName,
        "has-auditor-role",
        [Cl.uint(campaignId), Cl.principal(wallet1)],
        deployer
      );

      expect(issuerCheck.result).toBeBool(true);
      expect(merchantCheck.result).toBeBool(true);
      expect(auditorCheck.result).toBeBool(false);
    });

    it("should return correct campaign status", () => {
      // Campaign should not be open yet (starts in future)
      const isOpen = simnet.callReadOnlyFn(
        contractName,
        "campaign-open",
        [Cl.uint(campaignId)],
        deployer
      );

      expect(isOpen.result).toBeBool(false);

      // Mine blocks to make it active
      simnet.mineEmptyBlocks(15);

      const isOpenNow = simnet.callReadOnlyFn(
        contractName,
        "campaign-open",
        [Cl.uint(campaignId)],
        deployer
      );

      expect(isOpenNow.result).toBeBool(true);
    });

    it("should return correct redemption window status", () => {
      const inWindow = simnet.callReadOnlyFn(
        contractName,
        "within-redemption-window",
        [Cl.uint(campaignId)],
        deployer
      );

      expect(inWindow.result).toBeBool(false);

      // Mine blocks to get into redemption window
      simnet.mineEmptyBlocks(15);

      const inWindowNow = simnet.callReadOnlyFn(
        contractName,
        "within-redemption-window",
        [Cl.uint(campaignId)],
        deployer
      );

      expect(inWindowNow.result).toBeBool(true);
    });
  });
});