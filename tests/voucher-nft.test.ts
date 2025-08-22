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

// Test constants
const sampleMerkleRoot = "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef";

describe("Voucher NFT Contract", () => {
  let campaignId: number;

  beforeEach(() => {
    // Create a test campaign first
    const startBlock = simnet.blockHeight + 10;
    const endBlock = startBlock + 100;
    const redemptionEndBlock = endBlock + 50;

    const campaignResponse = simnet.callPublicFn(
      campaignRegistryContract,
      "create-campaign",
      [
        Cl.stringAscii("Test Campaign"),
        Cl.stringUtf8("Campaign for NFT testing"),
        Cl.uint(1000000),
        Cl.bufferFromHex(sampleMerkleRoot.slice(2)),
        Cl.uint(startBlock),
        Cl.uint(endBlock),
        Cl.uint(redemptionEndBlock),
        Cl.uint(100000), // Increased cap to accommodate test voucher amounts
      ],
      deployer
    );

    campaignId = 1;
    expect(campaignResponse.result).toBeOk(Cl.uint(campaignId));
    
    // Add issuer role to deployer so they can mint vouchers
    const roleResponse = simnet.callPublicFn(
      campaignRegistryContract,
      "add-role",
      [
        Cl.uint(campaignId),
        Cl.principal(deployer),
        Cl.bool(true), // is-issuer
        Cl.bool(false), // is-merchant
        Cl.bool(false), // is-auditor
        Cl.bool(false), // is-oracle
      ],
      deployer
    );
    expect(roleResponse.result).toBeOk(Cl.bool(true));
    
    // Activate the campaign by advancing to start block
    simnet.mineEmptyBlocks(15);
  });

  describe("SIP-009 Compliance", () => {
    it("should implement get-last-token-id correctly", () => {
      const response = simnet.callReadOnlyFn(
        voucherNftContract,
        "get-last-token-id",
        [],
        deployer
      );

      expect(response.result).toBeOk(Cl.uint(0)); // No tokens minted yet
    });

    it("should return none for non-existent token URI", () => {
      const response = simnet.callReadOnlyFn(
        voucherNftContract,
        "get-token-uri",
        [Cl.uint(999)],
        deployer
      );

      expect(response.result).toBeOk(Cl.none());
    });

    it("should return none for non-existent token owner", () => {
      const response = simnet.callReadOnlyFn(
        voucherNftContract,
        "get-owner",
        [Cl.uint(999)],
        deployer
      );

      expect(response.result).toBeOk(Cl.none());
    });
  });

  describe("Voucher Minting", () => {
    it("should mint voucher successfully with valid parameters", () => {
      const expiry = simnet.blockHeight + 200;

      const response = simnet.callPublicFn(
        voucherNftContract,
        "mint-voucher",
        [
          Cl.principal(wallet1),
          Cl.uint(campaignId),
          Cl.uint(50000),
          Cl.uint(expiry),
          Cl.stringAscii("food-aid"),
        ],
        deployer
      );

      expect(response.result).toBeOk(Cl.uint(1));

      // Verify token was minted
      const lastTokenId = simnet.callReadOnlyFn(
        voucherNftContract,
        "get-last-token-id",
        [],
        deployer
      );
      expect(lastTokenId.result).toBeOk(Cl.uint(1));

      // Verify ownership
      const owner = simnet.callReadOnlyFn(
        voucherNftContract,
        "get-owner",
        [Cl.uint(1)],
        deployer
      );
      expect(owner.result).toBeOk(Cl.some(Cl.principal(wallet1)));
    });

    it("should fail to mint with zero face value", () => {
      const expiry = simnet.blockHeight + 200;

      const response = simnet.callPublicFn(
        voucherNftContract,
        "mint-voucher",
        [
          Cl.principal(wallet1),
          Cl.uint(campaignId),
          Cl.uint(0), // Zero face value
          Cl.uint(expiry),
          Cl.stringAscii("invalid"),
        ],
        deployer
      );

      expect(response.result).toBeErr(Cl.uint(2008)); // ERR-INVALID-AMOUNT
    });

    it("should fail to mint with past expiry", () => {
      const pastExpiry = simnet.blockHeight - 10;

      const response = simnet.callPublicFn(
        voucherNftContract,
        "mint-voucher",
        [
          Cl.principal(wallet1),
          Cl.uint(campaignId),
          Cl.uint(50000),
          Cl.uint(pastExpiry), // Past expiry
          Cl.stringAscii("expired"),
        ],
        deployer
      );

      expect(response.result).toBeErr(Cl.uint(2002)); // ERR-VOUCHER-EXPIRED
    });

    it("should track campaign budget correctly during minting", () => {
      const expiry = simnet.blockHeight + 200;

      // Mint first voucher
      const response1 = simnet.callPublicFn(
        voucherNftContract,
        "mint-voucher",
        [
          Cl.principal(wallet1),
          Cl.uint(campaignId),
          Cl.uint(30000),
          Cl.uint(expiry),
          Cl.stringAscii("first"),
        ],
        deployer
      );
      expect(response1.result).toBeOk(Cl.uint(1));

      // Check campaign spent amount
      const campaign = simnet.callReadOnlyFn(
        campaignRegistryContract,
        "get-campaign",
        [Cl.uint(campaignId)],
        deployer
      );

      const campaignData = Cl.unwrap(campaign.result);
      expect(Cl.unwrap(campaignData, "spent")).toBeUint(30000);
    });
  });

  describe("Voucher Metadata and State", () => {
    let tokenId: number;

    beforeEach(() => {
      const expiry = simnet.blockHeight + 200;

      const response = simnet.callPublicFn(
        voucherNftContract,
        "mint-voucher",
        [
          Cl.principal(wallet1),
          Cl.uint(campaignId),
          Cl.uint(75000),
          Cl.uint(expiry),
          Cl.stringAscii("test-voucher"),
        ],
        deployer
      );

      tokenId = 1;
      expect(response.result).toBeOk(Cl.uint(tokenId));
    });

    it("should return correct voucher metadata", () => {
      const metadata = simnet.callReadOnlyFn(
        voucherNftContract,
        "get-voucher-metadata",
        [Cl.uint(tokenId)],
        deployer
      );

      expect(metadata.result).toBeSome();
      const metadataData = Cl.unwrap(metadata.result);
      
      expect(Cl.unwrap(metadataData, "campaign-id")).toBeUint(campaignId);
      expect(Cl.unwrap(metadataData, "face-value")).toBeUint(75000);
      expect(Cl.unwrap(metadataData, "beneficiary")).toBePrincipal(wallet1);
      expect(Cl.unwrap(metadataData, "spent")).toBeBool(false);
      expect(Cl.unwrap(metadataData, "spent-amount")).toBeUint(0);
      expect(Cl.unwrap(metadataData, "policy")).toBeAscii("test-voucher");
    });

    it("should return correct voucher details with computed fields", () => {
      const details = simnet.callReadOnlyFn(
        voucherNftContract,
        "get-voucher-details",
        [Cl.uint(tokenId)],
        deployer
      );

      expect(details.result).toBeSome();
      const detailsData = Cl.unwrap(details.result);
      
      expect(Cl.unwrap(detailsData, "remaining-value")).toBeUint(75000);
      expect(Cl.unwrap(detailsData, "is-expired")).toBeBool(false);
      expect(Cl.unwrap(detailsData, "is-spent")).toBeBool(false);
    });

    it("should correctly identify non-expired voucher", () => {
      const isExpired = simnet.callReadOnlyFn(
        voucherNftContract,
        "is-expired",
        [Cl.uint(tokenId)],
        deployer
      );

      expect(isExpired.result).toBeBool(false);
    });

    it("should correctly identify expired voucher", () => {
      // Advance blocks past expiry
      simnet.mineEmptyBlocks(300);

      const isExpired = simnet.callReadOnlyFn(
        voucherNftContract,
        "is-expired",
        [Cl.uint(tokenId)],
        deployer
      );

      expect(isExpired.result).toBeBool(true);
    });

    it("should correctly identify unspent voucher", () => {
      const isSpent = simnet.callReadOnlyFn(
        voucherNftContract,
        "is-spent",
        [Cl.uint(tokenId)],
        deployer
      );

      expect(isSpent.result).toBeBool(false);
    });

    it("should return correct remaining value", () => {
      const remainingValue = simnet.callReadOnlyFn(
        voucherNftContract,
        "get-remaining-value",
        [Cl.uint(tokenId)],
        deployer
      );

      expect(remainingValue.result).toBeUint(75000);
    });
  });

  describe("Voucher Transfers", () => {
    let tokenId: number;

    beforeEach(() => {
      const expiry = simnet.blockHeight + 200;

      const response = simnet.callPublicFn(
        voucherNftContract,
        "mint-voucher",
        [
          Cl.principal(wallet1),
          Cl.uint(campaignId),
          Cl.uint(50000),
          Cl.uint(expiry),
          Cl.stringAscii("transfer-test"),
        ],
        deployer
      );

      tokenId = 1;
      expect(response.result).toBeOk(Cl.uint(tokenId));
    });

    it("should allow owner to transfer voucher", () => {
      const response = simnet.callPublicFn(
        voucherNftContract,
        "transfer",
        [
          Cl.uint(tokenId),
          Cl.principal(wallet1), // Current owner
          Cl.principal(wallet2), // New owner
        ],
        wallet1
      );

      expect(response.result).toBeOk(Cl.bool(true));

      // Verify ownership changed
      const newOwner = simnet.callReadOnlyFn(
        voucherNftContract,
        "get-owner",
        [Cl.uint(tokenId)],
        deployer
      );
      expect(newOwner.result).toBeOk(Cl.some(Cl.principal(wallet2)));
    });

    it("should update beneficiary metadata on first transfer", () => {
      // Transfer from original beneficiary to merchant
      simnet.callPublicFn(
        voucherNftContract,
        "transfer",
        [
          Cl.uint(tokenId),
          Cl.principal(wallet1),
          Cl.principal(wallet2),
        ],
        wallet1
      );

      // Check that beneficiary field is updated
      const metadata = simnet.callReadOnlyFn(
        voucherNftContract,
        "get-voucher-metadata",
        [Cl.uint(tokenId)],
        deployer
      );

      const metadataData = Cl.unwrap(metadata.result);
      expect(Cl.unwrap(metadataData, "beneficiary")).toBePrincipal(wallet2);
    });

    it("should fail when non-owner tries to transfer", () => {
      const response = simnet.callPublicFn(
        voucherNftContract,
        "transfer",
        [
          Cl.uint(tokenId),
          Cl.principal(wallet1),
          Cl.principal(wallet2),
        ],
        wallet3 // Not the owner
      );

      expect(response.result).toBeErr(Cl.uint(2000)); // ERR-NOT-AUTHORIZED
    });

    it("should fail to transfer to same recipient", () => {
      const response = simnet.callPublicFn(
        voucherNftContract,
        "transfer",
        [
          Cl.uint(tokenId),
          Cl.principal(wallet1),
          Cl.principal(wallet1), // Same as sender
        ],
        wallet1
      );

      expect(response.result).toBeErr(Cl.uint(2004)); // ERR-INVALID-RECIPIENT
    });

    it("should fail to transfer expired voucher", () => {
      // Advance blocks past expiry
      simnet.mineEmptyBlocks(300);

      const response = simnet.callPublicFn(
        voucherNftContract,
        "transfer",
        [
          Cl.uint(tokenId),
          Cl.principal(wallet1),
          Cl.principal(wallet2),
        ],
        wallet1
      );

      expect(response.result).toBeErr(Cl.uint(2007)); // ERR-TRANSFER-RESTRICTED
    });

    it("should check transfer eligibility correctly", () => {
      const canTransfer = simnet.callReadOnlyFn(
        voucherNftContract,
        "can-transfer",
        [
          Cl.uint(tokenId),
          Cl.principal(wallet1),
          Cl.principal(wallet2),
        ],
        deployer
      );

      expect(canTransfer.result).toBeBool(true);
    });
  });

  describe("Voucher Approval System", () => {
    let tokenId: number;

    beforeEach(() => {
      const expiry = simnet.blockHeight + 200;

      const response = simnet.callPublicFn(
        voucherNftContract,
        "mint-voucher",
        [
          Cl.principal(wallet1),
          Cl.uint(campaignId),
          Cl.uint(50000),
          Cl.uint(expiry),
          Cl.stringAscii("approval-test"),
        ],
        deployer
      );

      tokenId = 1;
      expect(response.result).toBeOk(Cl.uint(tokenId));
    });

    it("should allow owner to approve another principal", () => {
      const response = simnet.callPublicFn(
        voucherNftContract,
        "approve",
        [
          Cl.uint(tokenId),
          Cl.principal(wallet2),
        ],
        wallet1
      );

      expect(response.result).toBeOk(Cl.bool(true));

      // Verify approval
      const isApproved = simnet.callReadOnlyFn(
        voucherNftContract,
        "is-approved",
        [
          Cl.uint(tokenId),
          Cl.principal(wallet2),
        ],
        deployer
      );

      expect(isApproved.result).toBeBool(true);
    });

    it("should fail when non-owner tries to approve", () => {
      const response = simnet.callPublicFn(
        voucherNftContract,
        "approve",
        [
          Cl.uint(tokenId),
          Cl.principal(wallet3),
        ],
        wallet2 // Not the owner
      );

      expect(response.result).toBeErr(Cl.uint(2001)); // ERR-NOT-TOKEN-OWNER
    });

    it("should fail to approve self", () => {
      const response = simnet.callPublicFn(
        voucherNftContract,
        "approve",
        [
          Cl.uint(tokenId),
          Cl.principal(wallet1), // Same as owner
        ],
        wallet1
      );

      expect(response.result).toBeErr(Cl.uint(2004)); // ERR-INVALID-RECIPIENT
    });

    it("should allow owner to revoke approval", () => {
      // First approve
      simnet.callPublicFn(
        voucherNftContract,
        "approve",
        [Cl.uint(tokenId), Cl.principal(wallet2)],
        wallet1
      );

      // Then revoke
      const response = simnet.callPublicFn(
        voucherNftContract,
        "revoke-approval",
        [
          Cl.uint(tokenId),
          Cl.principal(wallet2),
        ],
        wallet1
      );

      expect(response.result).toBeOk(Cl.bool(true));

      // Verify approval is revoked
      const isApproved = simnet.callReadOnlyFn(
        voucherNftContract,
        "is-approved",
        [
          Cl.uint(tokenId),
          Cl.principal(wallet2),
        ],
        deployer
      );

      expect(isApproved.result).toBeBool(false);
    });
  });

  describe("Voucher Redemption", () => {
    let tokenId: number;

    beforeEach(() => {
      const expiry = simnet.blockHeight + 200;

      const response = simnet.callPublicFn(
        voucherNftContract,
        "mint-voucher",
        [
          Cl.principal(wallet1),
          Cl.uint(campaignId),
          Cl.uint(100000),
          Cl.uint(expiry),
          Cl.stringAscii("redemption-test"),
        ],
        deployer
      );

      tokenId = 1;
      expect(response.result).toBeOk(Cl.uint(tokenId));
    });

    it("should allow partial redemption by owner", () => {
      const response = simnet.callPublicFn(
        voucherNftContract,
        "redeem-voucher",
        [
          Cl.uint(tokenId),
          Cl.principal(wallet2), // Merchant
          Cl.uint(30000),        // Partial amount
        ],
        wallet1
      );

      expect(response.result).toBeOk(Cl.bool(true));

      // Check remaining value
      const remainingValue = simnet.callReadOnlyFn(
        voucherNftContract,
        "get-remaining-value",
        [Cl.uint(tokenId)],
        deployer
      );

      expect(remainingValue.result).toBeUint(70000);

      // Voucher should not be fully spent yet
      const isSpent = simnet.callReadOnlyFn(
        voucherNftContract,
        "is-spent",
        [Cl.uint(tokenId)],
        deployer
      );

      expect(isSpent.result).toBeBool(false);
    });

    it("should mark voucher as spent after full redemption", () => {
      // Full redemption
      const response = simnet.callPublicFn(
        voucherNftContract,
        "redeem-voucher",
        [
          Cl.uint(tokenId),
          Cl.principal(wallet2),
          Cl.uint(100000), // Full amount
        ],
        wallet1
      );

      expect(response.result).toBeOk(Cl.bool(true));

      // Check spent status
      const isSpent = simnet.callReadOnlyFn(
        voucherNftContract,
        "is-spent",
        [Cl.uint(tokenId)],
        deployer
      );

      expect(isSpent.result).toBeBool(true);

      // Remaining value should be zero
      const remainingValue = simnet.callReadOnlyFn(
        voucherNftContract,
        "get-remaining-value",
        [Cl.uint(tokenId)],
        deployer
      );

      expect(remainingValue.result).toBeUint(0);
    });

    it("should fail to redeem zero amount", () => {
      const response = simnet.callPublicFn(
        voucherNftContract,
        "redeem-voucher",
        [
          Cl.uint(tokenId),
          Cl.principal(wallet2),
          Cl.uint(0), // Zero amount
        ],
        wallet1
      );

      expect(response.result).toBeErr(Cl.uint(2008)); // ERR-INVALID-AMOUNT
    });

    it("should fail to redeem more than face value", () => {
      const response = simnet.callPublicFn(
        voucherNftContract,
        "redeem-voucher",
        [
          Cl.uint(tokenId),
          Cl.principal(wallet2),
          Cl.uint(150000), // More than face value
        ],
        wallet1
      );

      expect(response.result).toBeErr(Cl.uint(2008)); // ERR-INVALID-AMOUNT
    });

    it("should fail to redeem already spent voucher", () => {
      // First redemption (full amount)
      simnet.callPublicFn(
        voucherNftContract,
        "redeem-voucher",
        [Cl.uint(tokenId), Cl.principal(wallet2), Cl.uint(100000)],
        wallet1
      );

      // Second redemption should fail
      const response = simnet.callPublicFn(
        voucherNftContract,
        "redeem-voucher",
        [
          Cl.uint(tokenId),
          Cl.principal(wallet2),
          Cl.uint(10000),
        ],
        wallet1
      );

      expect(response.result).toBeErr(Cl.uint(2003)); // ERR-VOUCHER-ALREADY-SPENT
    });

    it("should fail to redeem expired voucher", () => {
      // Advance blocks past expiry
      simnet.mineEmptyBlocks(300);

      const response = simnet.callPublicFn(
        voucherNftContract,
        "redeem-voucher",
        [
          Cl.uint(tokenId),
          Cl.principal(wallet2),
          Cl.uint(50000),
        ],
        wallet1
      );

      expect(response.result).toBeErr(Cl.uint(2002)); // ERR-VOUCHER-EXPIRED
    });

    it("should handle multiple partial redemptions", () => {
      // First partial redemption
      simnet.callPublicFn(
        voucherNftContract,
        "redeem-voucher",
        [Cl.uint(tokenId), Cl.principal(wallet2), Cl.uint(25000)],
        wallet1
      );

      // Second partial redemption
      simnet.callPublicFn(
        voucherNftContract,
        "redeem-voucher",
        [Cl.uint(tokenId), Cl.principal(wallet2), Cl.uint(35000)],
        wallet1
      );

      // Third redemption (remaining amount)
      const response = simnet.callPublicFn(
        voucherNftContract,
        "redeem-voucher",
        [Cl.uint(tokenId), Cl.principal(wallet2), Cl.uint(40000)],
        wallet1
      );

      expect(response.result).toBeOk(Cl.bool(true));

      // Should be fully spent now
      const isSpent = simnet.callReadOnlyFn(
        voucherNftContract,
        "is-spent",
        [Cl.uint(tokenId)],
        deployer
      );

      expect(isSpent.result).toBeBool(true);
    });
  });

  describe("Token URI Management", () => {
    let tokenId: number;

    beforeEach(() => {
      const expiry = simnet.blockHeight + 200;

      const response = simnet.callPublicFn(
        voucherNftContract,
        "mint-voucher",
        [
          Cl.principal(wallet1),
          Cl.uint(campaignId),
          Cl.uint(50000),
          Cl.uint(expiry),
          Cl.stringAscii("uri-test"),
        ],
        deployer
      );

      tokenId = 1;
      expect(response.result).toBeOk(Cl.uint(tokenId));
    });

    it("should allow owner to set token URI", () => {
      const response = simnet.callPublicFn(
        voucherNftContract,
        "set-token-uri",
        [
          Cl.uint(tokenId),
          Cl.stringUtf8("https://api.example.com/voucher/1"),
        ],
        wallet1
      );

      expect(response.result).toBeOk(Cl.bool(true));

      // Verify URI was set
      const uri = simnet.callReadOnlyFn(
        voucherNftContract,
        "get-token-uri",
        [Cl.uint(tokenId)],
        deployer
      );

      expect(uri.result).toBeOk(
        Cl.some(Cl.stringUtf8("https://api.example.com/voucher/1"))
      );
    });

    it("should fail when non-owner tries to set URI", () => {
      const response = simnet.callPublicFn(
        voucherNftContract,
        "set-token-uri",
        [
          Cl.uint(tokenId),
          Cl.stringUtf8("https://malicious.com/voucher/1"),
        ],
        wallet2 // Not the owner
      );

      expect(response.result).toBeErr(Cl.uint(2001)); // ERR-NOT-TOKEN-OWNER
    });
  });

  describe("Batch Operations", () => {
    beforeEach(() => {
      const expiry = simnet.blockHeight + 200;

      // Mint multiple vouchers
      for (let i = 0; i < 3; i++) {
        simnet.callPublicFn(
          voucherNftContract,
          "mint-voucher",
          [
            Cl.principal(wallet1),
            Cl.uint(campaignId),
            Cl.uint(25000 + i * 10000),
            Cl.uint(expiry),
            Cl.stringAscii(`batch-${i + 1}`),
          ],
          deployer
        );
      }
    });

    it("should return details for multiple vouchers", () => {
      const response = simnet.callReadOnlyFn(
        voucherNftContract,
        "get-vouchers-batch",
        [Cl.list([Cl.uint(1), Cl.uint(2), Cl.uint(3)])],
        deployer
      );

      expect(response.result).toBeList();
      const results = Cl.unwrap(response.result);
      
      // All three should have details
      expect(results).toHaveLength(3);
      
      // Check first voucher details
      expect(results[0]).toBeSome();
    });

    it("should handle mixed existing and non-existing tokens", () => {
      const response = simnet.callReadOnlyFn(
        voucherNftContract,
        "get-vouchers-batch",
        [Cl.list([Cl.uint(1), Cl.uint(999), Cl.uint(2)])],
        deployer
      );

      expect(response.result).toBeList();
      const results = Cl.unwrap(response.result);
      
      expect(results).toHaveLength(3);
      expect(results[0]).toBeSome();    // Token 1 exists
      expect(results[1]).toBeNone();    // Token 999 doesn't exist
      expect(results[2]).toBeSome();    // Token 2 exists
    });
  });

  describe("Edge Cases and Error Conditions", () => {
    it("should handle operations on non-existent tokens", () => {
      const nonExistentId = 999;

      // Test get-voucher-details
      const details = simnet.callReadOnlyFn(
        voucherNftContract,
        "get-voucher-details",
        [Cl.uint(nonExistentId)],
        deployer
      );
      expect(details.result).toBeNone();

      // Test is-expired on non-existent token
      const isExpired = simnet.callReadOnlyFn(
        voucherNftContract,
        "is-expired",
        [Cl.uint(nonExistentId)],
        deployer
      );
      expect(isExpired.result).toBeBool(true); // Non-existent tokens are considered expired

      // Test redeem-voucher on non-existent token
      const redeemResponse = simnet.callPublicFn(
        voucherNftContract,
        "redeem-voucher",
        [
          Cl.uint(nonExistentId),
          Cl.principal(wallet1),
          Cl.uint(1000),
        ],
        deployer
      );
      expect(redeemResponse.result).toBeErr(Cl.uint(2006)); // ERR-TOKEN-NOT-FOUND
    });

    it("should handle authorization edge cases", () => {
      const expiry = simnet.blockHeight + 200;

      // Mint voucher
      simnet.callPublicFn(
        voucherNftContract,
        "mint-voucher",
        [
          Cl.principal(wallet1),
          Cl.uint(campaignId),
          Cl.uint(50000),
          Cl.uint(expiry),
          Cl.stringAscii("auth-test"),
        ],
        deployer
      );

      const tokenId = 1;

      // Test redemption by non-owner/non-authorized
      const redeemResponse = simnet.callPublicFn(
        voucherNftContract,
        "redeem-voucher",
        [
          Cl.uint(tokenId),
          Cl.principal(wallet3),
          Cl.uint(10000),
        ],
        wallet2 // Not owner or authorized
      );

      expect(redeemResponse.result).toBeErr(Cl.uint(2000)); // ERR-NOT-AUTHORIZED
    });
  });
});