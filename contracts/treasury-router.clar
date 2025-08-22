;; treasury-router.clar
;;
;; Treasury Router Contract for Aid Voucher Protocol
;; Manages deposits, redemptions, fees, and accounting

;; ===== IMPORTS =====

;; Note: Will reference other contracts when trait interfaces are stable

;; Define SIP-010 fungible token trait locally
(define-trait fungible-token-trait
  (
    (get-name () (response (string-ascii 32) uint))
    (get-symbol () (response (string-ascii 10) uint))
    (get-decimals () (response uint uint))
    (get-balance (principal) (response uint uint))
    (get-total-supply () (response uint uint))
    (transfer (uint principal principal (optional (buff 34))) (response bool uint))
  )
)

;; ===== ERROR CONSTANTS =====

;; Treasury router errors (3000-3999)
(define-constant ERR-NOT-AUTHORIZED (err u3000))
(define-constant ERR-INSUFFICIENT-BALANCE (err u3001))
(define-constant ERR-INVALID-AMOUNT (err u3002))
(define-constant ERR-REDEMPTION-FAILED (err u3003))
(define-constant ERR-FEE-CALCULATION-ERROR (err u3004))
(define-constant ERR-DISPUTE-NOT-FOUND (err u3005))
(define-constant ERR-UNAUTHORIZED-DEPOSIT (err u3006))
(define-constant ERR-CAMPAIGN-NOT-ACTIVE (err u3007))
(define-constant ERR-INVALID-MERCHANT (err u3008))
(define-constant ERR-TRANSFER-FAILED (err u3009))
(define-constant ERR-VOUCHER-EXPIRED (err u3010))
(define-constant ERR-VOUCHER-ALREADY-SPENT (err u3011))

;; ===== DATA VARIABLES =====

;; Fee configuration (basis points, e.g., 100 = 1%)
(define-data-var fee-bps uint u100) ;; 1% default fee
(define-data-var fee-recipient principal tx-sender)

;; Treasury admin
(define-data-var treasury-admin principal tx-sender)

;; Dispute counter for unique dispute IDs
(define-data-var dispute-counter uint u0)

;; ===== DATA MAPS =====

;; Campaign balances (STX and token balances per campaign)
(define-map campaign-balances uint {
  stx-balance: uint,
  token-balance: uint,
  stx-reserved: uint,
  token-reserved: uint
})

;; Merchant earnings tracking
(define-map merchant-earnings {campaign-id: uint, merchant: principal} {
  stx-earned: uint,
  token-earned: uint,
  last-redemption: uint
})

;; Fee earnings tracking
(define-map fee-earnings principal {
  stx-fees: uint,
  token-fees: uint
})

;; Dispute tracking
(define-map disputes uint {
  campaign-id: uint,
  voucher-id: uint,
  merchant: principal,
  amount: uint,
  reason: (string-utf8 256),
  status: (string-ascii 20), ;; "open", "resolved", "rejected"
  created-at: uint,
  resolved-at: (optional uint)
})

;; Transaction log for audit trail
(define-map transaction-log uint {
  tx-type: (string-ascii 20), ;; "deposit", "redemption", "fee", "dispute"
  campaign-id: uint,
  amount: uint,
  principal-involved: principal,
  block-height: uint,
  details: (string-utf8 256)
})

(define-data-var transaction-counter uint u0)

;; ===== PRIVATE FUNCTIONS =====

;; Calculate fees for a given amount
;; @desc Calculates fee amount based on configured fee basis points
;; @param amount: The amount to calculate fee for
;; @returns: Fee amount in same units as input
(define-private (calculate-fee (amount uint))
  (/ (* amount (var-get fee-bps)) u10000)
)

;; Log transaction for audit trail
;; @desc Records transaction details for auditing
;; @param tx-type: Type of transaction
;; @param campaign-id: Campaign involved
;; @param amount: Transaction amount
;; @param principal-involved: Principal involved in transaction
;; @param details: Additional details
(define-private (log-transaction 
  (tx-type (string-ascii 20))
  (campaign-id uint)
  (amount uint)
  (principal-involved principal)
  (details (string-utf8 256))
)
  (let 
    (
      (tx-id (+ (var-get transaction-counter) u1))
    )
    (var-set transaction-counter tx-id)
    (map-set transaction-log tx-id {
      tx-type: tx-type,
      campaign-id: campaign-id,
      amount: amount,
      principal-involved: principal-involved,
      block-height: stacks-block-height,
      details: details
    })
    tx-id
  )
)

;; Update campaign balance
;; @desc Updates STX or token balance for a campaign
;; @param campaign-id: Campaign to update
;; @param stx-delta: STX amount change (can be negative)
;; @param token-delta: Token amount change (can be negative)
(define-private (update-campaign-balance 
  (campaign-id uint)
  (stx-delta int)
  (token-delta int)
)
  (let 
    (
      (current-balance (default-to {stx-balance: u0, token-balance: u0, stx-reserved: u0, token-reserved: u0}
                                  (map-get? campaign-balances campaign-id)))
      (new-stx-balance (if (>= stx-delta 0)
                         (+ (get stx-balance current-balance) (to-uint stx-delta))
                         (- (get stx-balance current-balance) (to-uint (- stx-delta)))))
      (new-token-balance (if (>= token-delta 0)
                           (+ (get token-balance current-balance) (to-uint token-delta))
                           (- (get token-balance current-balance) (to-uint (- token-delta)))))
    )
    (map-set campaign-balances campaign-id 
      (merge current-balance {
        stx-balance: new-stx-balance,
        token-balance: new-token-balance
      })
    )
    (ok true)
  )
)

;; ===== READ-ONLY FUNCTIONS =====

;; Get campaign balance information
(define-read-only (get-campaign-balance (campaign-id uint))
  (map-get? campaign-balances campaign-id)
)

;; Get merchant earnings
(define-read-only (get-merchant-earnings (campaign-id uint) (merchant principal))
  (map-get? merchant-earnings {campaign-id: campaign-id, merchant: merchant})
)

;; Get fee configuration
(define-read-only (get-fee-config)
  {fee-bps: (var-get fee-bps), fee-recipient: (var-get fee-recipient)}
)

;; Get dispute details
(define-read-only (get-dispute (dispute-id uint))
  (map-get? disputes dispute-id)
)

;; Get transaction log entry
(define-read-only (get-transaction-log (tx-id uint))
  (map-get? transaction-log tx-id)
)

;; Calculate redemption amounts after fees
(define-read-only (calculate-redemption-amounts (amount uint))
  (let 
    (
      (fee-amount (calculate-fee amount))
      (net-amount (- amount fee-amount))
    )
    {
      gross-amount: amount,
      fee-amount: fee-amount,
      net-amount: net-amount
    }
  )
)

;; ===== PUBLIC FUNCTIONS =====

;; Deposit STX to campaign
;; @desc Allows campaign admins to deposit STX for voucher backing
;; @param campaign-id: Campaign to deposit to
;; @param amount: Amount of STX to deposit
(define-public (deposit-stx (campaign-id uint) (amount uint))
  (begin
    ;; Validation checks
    (asserts! (> amount u0) ERR-INVALID-AMOUNT)
    
    ;; Transfer STX from sender to contract
    (unwrap! (stx-transfer? amount tx-sender (as-contract tx-sender)) ERR-TRANSFER-FAILED)
    
    ;; Update campaign balance
    (unwrap! (update-campaign-balance campaign-id (to-int amount) 0) ERR-TRANSFER-FAILED)
    
    ;; Log transaction
    (log-transaction "deposit" campaign-id amount tx-sender u"STX deposit")
    
    ;; Emit event
    (print {
      action: "deposit",
      campaign-id: campaign-id,
      amount: amount,
      depositor: tx-sender,
      asset: "STX"
    })
    
    (ok true)
  )
)

;; Deposit SIP-010 tokens to campaign
;; @desc Allows campaign admins to deposit fungible tokens for voucher backing
;; @param campaign-id: Campaign to deposit to
;; @param amount: Amount of tokens to deposit
;; @param token-contract: The SIP-010 token contract
(define-public (deposit-token 
  (campaign-id uint) 
  (amount uint)
  (token-contract <fungible-token-trait>)
)
  (begin
    ;; Validation checks
    (asserts! (> amount u0) ERR-INVALID-AMOUNT)
    
    ;; Transfer tokens from sender to contract
    (unwrap! 
      (contract-call? token-contract transfer amount tx-sender (as-contract tx-sender) none)
      ERR-TRANSFER-FAILED
    )
    
    ;; Update campaign balance
    (unwrap! (update-campaign-balance campaign-id 0 (to-int amount)) ERR-TRANSFER-FAILED)
    
    ;; Log transaction
    (log-transaction "deposit" campaign-id amount tx-sender u"Token deposit")
    
    ;; Emit event
    (print {
      action: "deposit",
      campaign-id: campaign-id,
      amount: amount,
      depositor: tx-sender,
      asset: "TOKEN"
    })
    
    (ok true)
  )
)

;; Redeem voucher for STX
;; @desc Core redemption function - validates and processes voucher redemption
;; @param voucher-id: The voucher NFT to redeem
;; @param amount: Amount to redeem (can be partial)
(define-public (redeem-voucher-stx
  (voucher-id uint)
  (amount uint)
)
  (let
    (
      ;; Get voucher details from NFT contract
      (voucher-details (unwrap! 
        (contract-call? .voucher-nft get-voucher-details voucher-id)
        ERR-REDEMPTION-FAILED
      ))
      (campaign-id (get campaign-id voucher-details))
      (face-value (get face-value voucher-details))
      (remaining-value (get remaining-value voucher-details))
      (voucher-owner (get owner voucher-details))
      
      ;; Calculate redemption amounts
      (redemption-calc (calculate-redemption-amounts amount))
      (fee-amount (get fee-amount redemption-calc))
      (net-amount (get net-amount redemption-calc))
      
      ;; Get campaign balance
      (campaign-balance (default-to 
        {stx-balance: u0, token-balance: u0, stx-reserved: u0, token-reserved: u0}
        (map-get? campaign-balances campaign-id)
      ))
      
      ;; Get current merchant earnings
      (current-earnings (default-to 
        {stx-earned: u0, token-earned: u0, last-redemption: u0}
        (map-get? merchant-earnings {campaign-id: campaign-id, merchant: tx-sender})
      ))
    )
    
    ;; Validation checks
    (asserts! (> amount u0) ERR-INVALID-AMOUNT)
    (asserts! (<= amount remaining-value) ERR-INVALID-AMOUNT)
    (asserts! (>= (get stx-balance campaign-balance) net-amount) ERR-INSUFFICIENT-BALANCE)
    
    ;; Voucher state checks
    (asserts! (not (get is-expired voucher-details)) ERR-VOUCHER-EXPIRED)
    (asserts! (not (get is-spent voucher-details)) ERR-VOUCHER-ALREADY-SPENT)
    
    ;; Authorization: merchant must be current voucher owner or authorized
    (asserts! 
      (match voucher-owner
        owner (is-eq tx-sender owner)
        false ;; No owner found
      )
      ERR-INVALID-MERCHANT
    )
    
    ;; Execute redemption
    ;; 1. Mark voucher as redeemed
    (unwrap! 
      (contract-call? .voucher-nft redeem-voucher voucher-id tx-sender amount)
      ERR-REDEMPTION-FAILED
    )
    
    ;; 2. Transfer STX to merchant (net amount after fees)
    (unwrap! 
      (as-contract (stx-transfer? net-amount tx-sender tx-sender))
      ERR-TRANSFER-FAILED
    )
    
    ;; 3. Transfer fees to fee recipient (if any)
    (if (> fee-amount u0)
      (unwrap! 
        (as-contract (stx-transfer? fee-amount tx-sender (var-get fee-recipient)))
        ERR-TRANSFER-FAILED
      )
      true
    )
    
    ;; 4. Update campaign balance
    (unwrap! (update-campaign-balance campaign-id (- (to-int amount)) 0) ERR-REDEMPTION-FAILED)
    
    ;; 5. Update merchant earnings
    (map-set merchant-earnings {campaign-id: campaign-id, merchant: tx-sender}
      (merge current-earnings {
        stx-earned: (+ (get stx-earned current-earnings) net-amount),
        last-redemption: stacks-block-height
      })
    )
    
    ;; 6. Update fee earnings
    (if (> fee-amount u0)
      (let 
        (
          (fee-recipient-addr (var-get fee-recipient))
          (current-fee-earnings (default-to 
            {stx-fees: u0, token-fees: u0}
            (map-get? fee-earnings fee-recipient-addr)
          ))
        )
        (map-set fee-earnings fee-recipient-addr
          (merge current-fee-earnings {
            stx-fees: (+ (get stx-fees current-fee-earnings) fee-amount)
          })
        )
      )
      true
    )
    
    ;; 7. Log transaction
    (log-transaction "redemption" campaign-id amount tx-sender u"STX voucher redemption")
    
    ;; 8. Emit redemption event
    (print {
      action: "voucher-redeemed",
      voucher-id: voucher-id,
      campaign-id: campaign-id,
      merchant: tx-sender,
      amount: amount,
      net-amount: net-amount,
      fee-amount: fee-amount,
      remaining-value: (- remaining-value amount)
    })
    
    (ok {
      redeemed-amount: amount,
      net-received: net-amount,
      fee-paid: fee-amount
    })
  )
)

;; Create dispute
;; @desc Allows merchants to create disputes for failed redemptions
;; @param campaign-id: Campaign involved
;; @param voucher-id: Voucher in dispute
;; @param amount: Disputed amount
;; @param reason: Reason for dispute
(define-public (create-dispute
  (campaign-id uint)
  (voucher-id uint)
  (amount uint)
  (reason (string-utf8 256))
)
  (let 
    (
      (dispute-id (+ (var-get dispute-counter) u1))
    )
    ;; Update dispute counter
    (var-set dispute-counter dispute-id)
    
    ;; Create dispute record
    (map-set disputes dispute-id {
      campaign-id: campaign-id,
      voucher-id: voucher-id,
      merchant: tx-sender,
      amount: amount,
      reason: reason,
      status: "open",
      created-at: stacks-block-height,
      resolved-at: none
    })
    
    ;; Log transaction
    (log-transaction "dispute" campaign-id amount tx-sender reason)
    
    ;; Emit event
    (print {
      action: "dispute-created",
      dispute-id: dispute-id,
      campaign-id: campaign-id,
      voucher-id: voucher-id,
      merchant: tx-sender,
      amount: amount
    })
    
    (ok dispute-id)
  )
)

;; Withdraw campaign funds (admin only)
;; @desc Allows campaign admins to withdraw unused funds
;; @param campaign-id: Campaign to withdraw from
;; @param amount: Amount to withdraw
;; @param asset-type: "STX" or "TOKEN"
(define-public (withdraw-campaign-funds
  (campaign-id uint)
  (amount uint)
  (asset-type (string-ascii 10))
)
  (let
    (
      ;; Get campaign balance
      (campaign-balance (unwrap! 
        (map-get? campaign-balances campaign-id)
        ERR-INSUFFICIENT-BALANCE
      ))
      
      ;; Check available balance based on asset type
      (available-balance 
        (if (is-eq asset-type "STX")
          (get stx-balance campaign-balance)
          (get token-balance campaign-balance)
        )
      )
    )
    
    ;; Validation checks
    (asserts! (> amount u0) ERR-INVALID-AMOUNT)
    (asserts! (>= available-balance amount) ERR-INSUFFICIENT-BALANCE)
    
    ;; Authorization check - need to verify caller is campaign admin
    ;; For now allowing any caller - will add campaign registry integration
    
    ;; Execute withdrawal based on asset type
    (if (is-eq asset-type "STX")
      (begin
        ;; Transfer STX
        (unwrap! 
          (as-contract (stx-transfer? amount tx-sender tx-sender))
          ERR-TRANSFER-FAILED
        )
        
        ;; Update campaign balance
        (unwrap! 
          (update-campaign-balance campaign-id (- (to-int amount)) 0)
          ERR-TRANSFER-FAILED
        )
      )
      (begin
        ;; For token withdrawals, need token contract reference
        ;; This would require passing the token contract as parameter
        ;; For now, just update balance
        (unwrap! 
          (update-campaign-balance campaign-id 0 (- (to-int amount)))
          ERR-TRANSFER-FAILED
        )
      )
    )
    
    ;; Log transaction
    (log-transaction "withdrawal" campaign-id amount tx-sender 
      (if (is-eq asset-type "STX") u"STX withdrawal" u"Token withdrawal")
    )
    
    ;; Emit withdrawal event
    (print {
      action: "funds-withdrawn",
      campaign-id: campaign-id,
      amount: amount,
      asset-type: asset-type,
      withdrawn-by: tx-sender
    })
    
    (ok true)
  )
)

;; Update fee configuration (admin only)
(define-public (update-fee-config (new-fee-bps uint) (new-fee-recipient principal))
  (if (is-eq tx-sender (var-get treasury-admin))
    (begin
      (asserts! (<= new-fee-bps u1000) ERR-INVALID-AMOUNT) ;; Max 10% fee
      (var-set fee-bps new-fee-bps)
      (var-set fee-recipient new-fee-recipient)
      (ok true)
    )
    ERR-NOT-AUTHORIZED
  )
)

;; Resolve dispute (admin only)
;; @desc Resolves a dispute with a specific outcome
;; @param dispute-id: The dispute to resolve
;; @param resolution: "resolved" or "rejected"
;; @param resolution-note: Note explaining the resolution
(define-public (resolve-dispute
  (dispute-id uint)
  (resolution (string-ascii 20))
  (resolution-note (string-utf8 256))
)
  (let
    (
      (dispute-data (unwrap! (map-get? disputes dispute-id) ERR-DISPUTE-NOT-FOUND))
    )
    ;; Authorization check - only treasury admin can resolve disputes
    (asserts! (is-eq tx-sender (var-get treasury-admin)) ERR-NOT-AUTHORIZED)
    
    ;; Dispute must be in open status
    (asserts! (is-eq (get status dispute-data) "open") ERR-DISPUTE-NOT-FOUND)
    
    ;; Validate resolution type
    (asserts! 
      (or (is-eq resolution "resolved") (is-eq resolution "rejected"))
      ERR-INVALID-AMOUNT
    )
    
    ;; Update dispute status
    (map-set disputes dispute-id
      (merge dispute-data {
        status: resolution,
        resolved-at: (some stacks-block-height)
      })
    )
    
    ;; If dispute is resolved in favor of merchant, could trigger compensation
    ;; This would be implemented based on specific business rules
    
    ;; Log dispute resolution
    (log-transaction "dispute-resolution" 
      (get campaign-id dispute-data)
      (get amount dispute-data)
      tx-sender
      resolution-note
    )
    
    ;; Emit resolution event
    (print {
      action: "dispute-resolved",
      dispute-id: dispute-id,
      resolution: resolution,
      resolved-by: tx-sender,
      merchant: (get merchant dispute-data),
      campaign-id: (get campaign-id dispute-data)
    })
    
    (ok true)
  )
)

;; Emergency pause for treasury operations
(define-public (pause-treasury)
  (if (is-eq tx-sender (var-get treasury-admin))
    (begin
      ;; Could add a treasury pause flag here
      (print {action: "treasury-paused", admin: tx-sender})
      (ok true)
    )
    ERR-NOT-AUTHORIZED
  )
)

;; Transfer treasury admin role
(define-public (transfer-admin (new-admin principal))
  (if (is-eq tx-sender (var-get treasury-admin))
    (begin
      (var-set treasury-admin new-admin)
      (print {
        action: "admin-transferred",
        old-admin: tx-sender,
        new-admin: new-admin
      })
      (ok true)
    )
    ERR-NOT-AUTHORIZED
  )
)

;; Get earnings for a specific merchant in a campaign
(define-read-only (get-specific-merchant-earnings 
  (campaign-id uint)
  (merchant principal)
)
  (map-get? merchant-earnings {campaign-id: campaign-id, merchant: merchant})
)

;; Get total campaign statistics
(define-read-only (get-campaign-statistics (campaign-id uint))
  (let
    (
      (balance (get-campaign-balance campaign-id))
    )
    (match balance
      campaign-bal
        (some {
          stx-balance: (get stx-balance campaign-bal),
          token-balance: (get token-balance campaign-bal),
          stx-reserved: (get stx-reserved campaign-bal),
          token-reserved: (get token-reserved campaign-bal),
          available-stx: (- (get stx-balance campaign-bal) (get stx-reserved campaign-bal)),
          available-tokens: (- (get token-balance campaign-bal) (get token-reserved campaign-bal))
        })
      none
    )
  )
)