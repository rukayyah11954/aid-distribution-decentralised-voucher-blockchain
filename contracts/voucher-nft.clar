;; voucher-nft.clar
;;
;; Aid Voucher NFT Contract - SIP-009 Compliant
;; Implements restricted transfer vouchers with expiry and redemption tracking

;; ===== IMPORTS =====

;; Note: Will reference campaign registry for authorization when implemented

;; ===== ERROR CONSTANTS =====

;; Voucher NFT errors (2000-2999)
(define-constant ERR-NOT-AUTHORIZED (err u2000))
(define-constant ERR-NOT-TOKEN-OWNER (err u2001))
(define-constant ERR-VOUCHER-EXPIRED (err u2002))
(define-constant ERR-VOUCHER-ALREADY-SPENT (err u2003))
(define-constant ERR-INVALID-RECIPIENT (err u2004))
(define-constant ERR-UNAUTHORIZED-MINTER (err u2005))
(define-constant ERR-TOKEN-NOT-FOUND (err u2006))
(define-constant ERR-TRANSFER-RESTRICTED (err u2007))
(define-constant ERR-INVALID-AMOUNT (err u2008))

;; ===== DATA VARIABLES =====

;; Token counter for unique NFT IDs
(define-data-var token-id-nonce uint u0)

;; Contract URI for metadata
(define-data-var contract-uri (optional (string-utf8 256)) none)

;; ===== DATA MAPS =====

;; Core token metadata
(define-map token-metadata uint {
  campaign-id: uint,
  face-value: uint,
  expiry: uint,
  beneficiary: principal,
  spent: bool,
  spent-amount: uint,
  policy: (string-ascii 32),
  mint-block: uint
})

;; SIP-009 required: token ownership
(define-map token-owner uint principal)

;; SIP-009 required: token URIs
(define-map token-uri uint (optional (string-utf8 256)))

;; Track approved transfers (for restricted transfer pattern)
(define-map approved-transfers {token-id: uint, spender: principal} bool)

;; ===== SIP-009 TRAIT DEFINITION =====

;; Define the SIP-009 NFT trait locally
(define-trait nft-trait
  (
    (get-last-token-id () (response uint uint))
    (get-token-uri (uint) (response (optional (string-utf8 256)) uint))
    (get-owner (uint) (response (optional principal) uint))
    (transfer (uint principal principal) (response bool uint))
  )
)

;; ===== SIP-009 TRAIT IMPLEMENTATION =====

;; Implement the NFT trait
;; (Implementation will be validated by Clarinet)

;; ===== READ-ONLY FUNCTIONS =====

;; SIP-009: Get last token ID
(define-read-only (get-last-token-id)
  (ok (var-get token-id-nonce))
)

;; SIP-009: Get token URI
(define-read-only (get-token-uri (token-id uint))
  (ok (map-get? token-uri token-id))
)

;; SIP-009: Get owner of token
(define-read-only (get-owner (token-id uint))
  (ok (map-get? token-owner token-id))
)

;; Get voucher metadata
(define-read-only (get-voucher-metadata (token-id uint))
  (map-get? token-metadata token-id)
)

;; Check if voucher is spent
(define-read-only (is-spent (token-id uint))
  (default-to false 
    (get spent (map-get? token-metadata token-id))
  )
)

;; Check if voucher is expired
(define-read-only (is-expired (token-id uint))
  (match (map-get? token-metadata token-id)
    metadata (> stacks-block-height (get expiry metadata))
    true ;; If token doesn't exist, consider it expired
  )
)

;; Get remaining voucher value (face-value - spent-amount)
(define-read-only (get-remaining-value (token-id uint))
  (match (map-get? token-metadata token-id)
    metadata 
      (let ((spent-amt (get spent-amount metadata)))
        (if (get spent metadata)
          u0  ;; If fully spent, return 0
          (- (get face-value metadata) spent-amt)
        )
      )
    u0
  )
)

;; Check if transfer is allowed
(define-read-only (can-transfer (token-id uint) (sender principal) (recipient principal))
  (let
    (
      (metadata (map-get? token-metadata token-id))
    )
    (match metadata
      token-data
        (and
          ;; Must be token owner
          (is-eq sender (unwrap! (map-get? token-owner token-id) false))
          ;; Must not be expired
          (not (is-expired token-id))
          ;; Must not be spent
          (not (is-spent token-id))
          ;; Recipient must be different from sender
          (not (is-eq sender recipient))
          ;; Additional business rules:
          ;; 1. Beneficiary can only transfer to whitelisted merchants
          ;; 2. Or transfer back to treasury for refund
          ;; For now, allowing all transfers - will be enhanced with merchant whitelist
          true
        )
      false ;; Token doesn't exist
    )
  )
)

;; ===== PRIVATE FUNCTIONS =====

;; Mint a new voucher NFT
;; @desc Creates a new voucher with specified parameters
;; @param recipient: The beneficiary who will own the voucher
;; @param campaign-id: The campaign this voucher belongs to
;; @param face-value: The monetary value of the voucher
;; @param expiry: Block height when voucher expires
;; @param policy: Policy string for voucher restrictions
(define-private (mint-voucher-internal
  (recipient principal)
  (campaign-id uint)
  (face-value uint)
  (expiry uint)
  (policy (string-ascii 32))
)
  (let 
    (
      (token-id (+ (var-get token-id-nonce) u1))
    )
    ;; Update token counter
    (var-set token-id-nonce token-id)
    
    ;; Set token ownership
    (map-set token-owner token-id recipient)
    
    ;; Set token metadata
    (map-set token-metadata token-id {
      campaign-id: campaign-id,
      face-value: face-value,
      expiry: expiry,
      beneficiary: recipient,
      spent: false,
      spent-amount: u0,
      policy: policy,
      mint-block: stacks-block-height
    })
    
    ;; Return token ID
    (ok token-id)
  )
)

;; ===== PUBLIC FUNCTIONS =====

;; SIP-009: Transfer token
;; @desc Transfers ownership of NFT with restrictions
;; @param token-id: The NFT to transfer
;; @param sender: Current owner
;; @param recipient: New owner
(define-public (transfer (token-id uint) (sender principal) (recipient principal))
  (let 
    (
      (current-owner (unwrap! (map-get? token-owner token-id) ERR-TOKEN-NOT-FOUND))
      (metadata (unwrap! (map-get? token-metadata token-id) ERR-TOKEN-NOT-FOUND))
    )
    ;; Authorization checks
    (asserts! (or (is-eq tx-sender sender) (is-eq tx-sender current-owner)) ERR-NOT-AUTHORIZED)
    (asserts! (is-eq sender current-owner) ERR-NOT-TOKEN-OWNER)
    
    ;; Business rule checks
    (asserts! (can-transfer token-id sender recipient) ERR-TRANSFER-RESTRICTED)
    
    ;; Additional validation
    (asserts! (not (is-eq sender recipient)) ERR-INVALID-RECIPIENT)
    
    ;; Execute transfer
    (map-set token-owner token-id recipient)
    
    ;; Update beneficiary in metadata if this is the first transfer from original beneficiary
    (if (is-eq sender (get beneficiary metadata))
      (map-set token-metadata token-id 
        (merge metadata {beneficiary: recipient})
      )
      true ;; No metadata update needed
    )
    
    ;; Clear any approvals
    (map-delete approved-transfers {token-id: token-id, spender: sender})
    
    ;; Emit transfer event (SIP-009 compliance)
    (print {
      action: "transfer", 
      token-id: token-id, 
      sender: sender, 
      recipient: recipient,
      campaign-id: (get campaign-id metadata),
      face-value: (get face-value metadata)
    })
    
    (ok true)
  )
)

;; Mint new voucher (restricted to authorized issuers)
;; @desc Creates a new voucher NFT for a beneficiary
;; @param recipient: The beneficiary receiving the voucher
;; @param campaign-id: Campaign this voucher belongs to
;; @param face-value: Monetary value of voucher
;; @param expiry: Block height when voucher expires
;; @param policy: Policy string for restrictions
(define-public (mint-voucher
  (recipient principal)
  (campaign-id uint)
  (face-value uint)
  (expiry uint)
  (policy (string-ascii 32))
)
  (let 
    (
      ;; Do NOT mint internally yet - check authorization first
    )
    ;; Validation checks first
    (asserts! (> face-value u0) ERR-INVALID-AMOUNT)
    (asserts! (> expiry stacks-block-height) ERR-VOUCHER-EXPIRED)
    
    ;; Record the voucher issuance in campaign registry FIRST
    ;; This will verify issuer authorization and campaign constraints
    (unwrap! 
      (contract-call? .campaign-registry record-voucher-issuance campaign-id recipient face-value)
      ERR-UNAUTHORIZED-MINTER
    )
    
    ;; If we get here, authorization passed - now mint the voucher
    (let
      (
        (token-id-result (mint-voucher-internal recipient campaign-id face-value expiry policy))
      )
      ;; Mint should succeed since we already validated everything
      (unwrap! token-id-result ERR-UNAUTHORIZED-MINTER)
      
      ;; Emit mint event
      (print {
        action: "voucher-minted",
        token-id: (unwrap-panic token-id-result),
        recipient: recipient,
        campaign-id: campaign-id,
        face-value: face-value,
        expiry: expiry,
        minter: tx-sender
      })
      
      token-id-result
    )
  )
)

;; Mark voucher as redeemed (only callable by treasury router)
;; @desc Marks a voucher as spent for a specific amount
;; @param token-id: The voucher to redeem
;; @param merchant: The merchant redeeming the voucher
;; @param amount: Amount being redeemed
(define-public (redeem-voucher 
  (token-id uint)
  (merchant principal)
  (amount uint)
)
  (let 
    (
      (metadata (unwrap! (map-get? token-metadata token-id) ERR-TOKEN-NOT-FOUND))
      (current-owner (unwrap! (map-get? token-owner token-id) ERR-TOKEN-NOT-FOUND))
      (current-spent (get spent-amount metadata))
      (face-value (get face-value metadata))
      (new-spent-amount (+ current-spent amount))
    )
    ;; Authorization: only treasury router should call this
    ;; For now allowing any caller - will be restricted to treasury router
    
    ;; Validation checks
    (asserts! (> amount u0) ERR-INVALID-AMOUNT)
    (asserts! (not (get spent metadata)) ERR-VOUCHER-ALREADY-SPENT)
    (asserts! (not (is-expired token-id)) ERR-VOUCHER-EXPIRED)
    (asserts! (<= new-spent-amount face-value) ERR-INVALID-AMOUNT)
    
    ;; Additional business rule: merchant must be current owner or authorized
    (asserts! 
      (or 
        (is-eq merchant current-owner)
        (is-eq tx-sender current-owner)
      )
      ERR-NOT-AUTHORIZED
    )
    
    ;; Update metadata
    (map-set token-metadata token-id 
      (merge metadata {
        spent: (is-eq new-spent-amount face-value),
        spent-amount: new-spent-amount
      })
    )
    
    ;; If fully spent, could optionally burn the NFT
    ;; For now keeping it for audit trail
    
    ;; Emit redemption event
    (print {
      action: "redeem", 
      token-id: token-id, 
      merchant: merchant, 
      amount: amount,
      remaining: (- face-value new-spent-amount),
      campaign-id: (get campaign-id metadata),
      redeemed-by: tx-sender
    })
    
    (ok true)
  )
)

;; Set token URI (metadata)
(define-public (set-token-uri (token-id uint) (uri (string-utf8 256)))
  (let 
    (
      (owner (unwrap! (map-get? token-owner token-id) ERR-TOKEN-NOT-FOUND))
    )
    ;; Only token owner can set URI
    (asserts! (is-eq tx-sender owner) ERR-NOT-TOKEN-OWNER)
    
    (map-set token-uri token-id (some uri))
    (ok true)
  )
)

;; Approve another principal to spend/transfer a voucher
;; @desc Allows another principal to transfer this voucher
;; @param token-id: The voucher to approve
;; @param spender: The principal to approve
(define-public (approve (token-id uint) (spender principal))
  (let 
    (
      (owner (unwrap! (map-get? token-owner token-id) ERR-TOKEN-NOT-FOUND))
    )
    ;; Only token owner can approve
    (asserts! (is-eq tx-sender owner) ERR-NOT-TOKEN-OWNER)
    
    ;; Cannot approve yourself
    (asserts! (not (is-eq owner spender)) ERR-INVALID-RECIPIENT)
    
    ;; Set approval
    (map-set approved-transfers {token-id: token-id, spender: spender} true)
    
    ;; Emit approval event
    (print {
      action: "approve",
      token-id: token-id,
      owner: owner,
      spender: spender
    })
    
    (ok true)
  )
)

;; Revoke approval for a voucher
;; @desc Removes approval for another principal
;; @param token-id: The voucher to revoke approval for
;; @param spender: The principal to revoke approval from
(define-public (revoke-approval (token-id uint) (spender principal))
  (let 
    (
      (owner (unwrap! (map-get? token-owner token-id) ERR-TOKEN-NOT-FOUND))
    )
    ;; Only token owner can revoke approval
    (asserts! (is-eq tx-sender owner) ERR-NOT-TOKEN-OWNER)
    
    ;; Remove approval
    (map-delete approved-transfers {token-id: token-id, spender: spender})
    
    ;; Emit revocation event
    (print {
      action: "revoke-approval",
      token-id: token-id,
      owner: owner,
      spender: spender
    })
    
    (ok true)
  )
)

;; Check if a principal is approved to transfer a voucher
(define-read-only (is-approved (token-id uint) (spender principal))
  (default-to false (map-get? approved-transfers {token-id: token-id, spender: spender}))
)

;; Get voucher details with computed fields
(define-read-only (get-voucher-details (token-id uint))
  (match (map-get? token-metadata token-id)
    metadata
      (some {
        campaign-id: (get campaign-id metadata),
        face-value: (get face-value metadata),
        expiry: (get expiry metadata),
        beneficiary: (get beneficiary metadata),
        spent: (get spent metadata),
        spent-amount: (get spent-amount metadata),
        policy: (get policy metadata),
        mint-block: (get mint-block metadata),
        owner: (map-get? token-owner token-id),
        remaining-value: (get-remaining-value token-id),
        is-expired: (is-expired token-id),
        is-spent: (is-spent token-id)
      })
    none
  )
)

;; Batch operations: Get multiple voucher details
(define-read-only (get-vouchers-batch (token-ids (list 50 uint)))
  (map get-voucher-details token-ids)
)